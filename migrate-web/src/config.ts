/**
 * Build-time configuration (PRD v1.9 §9.1). Every value comes from the environment Vite reads at build time; none is typed
 * by a visitor and none can be changed by a URL. A bad value stops the page with a reason rather than guessing.
 */
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { feeBpsFromSetting } from "@tools/fee.js";
import { migrationList, tickerFrom, usdcMigratedFrom, type MigrationEntry } from "./lib/migrations";

export interface PageConfig {
  rpcUrl: string;
  migration: Address;
  snapshotUrl: string;
  /** Required (page audit round 1, M-1): without it the pinned runtime behind forged init code would pass. */
  deployTx: Hex;
  /** The plan file's allowedModules, for the team view. null: no list was stated, so every module is flagged. */
  allowedModules: Address[] | null;
  /** VITE_LATE_RATE_TEXT followed by when it was measured (R9-18): "<text> (measured <date> UTC)". */
  lateRateText: string;
  /** VITE_CARRY_OVER_TEXT followed by when it was measured (R9-18). */
  carryOverText: string;
  /** VITE_LATE_RATE_MEASURED_AT and VITE_CARRY_OVER_MEASURED_AT, as unix seconds (R9-18). */
  lateRateMeasuredAt: number;
  carryOverMeasuredAt: number;
  /** HH2 (PRD v2.1): VITE_FEE_BPS, 0 to 500, the plan's feeBps. Absent is 0 (DEFAULT_FEE_BPS), the baseline: KAIRO launches at 0. */
  feeBps: bigint;
}

/**
 * M1.10, R9-12: the only VITE_* variables the page reads. Each is named so Vite replaces exactly that one at build time; passing
 * `import.meta.env` whole would put every VITE_* variable in the build's environment into the shipped JavaScript.
 * src/env.build.test.ts builds with a VITE_UNUSED_SECRET set and proves it never reaches dist/.
 */
export const PAGE_ENV_KEYS = ["VITE_ARC_RPC_URL", "VITE_MIGRATION_ADDRESS", "VITE_MIGRATION_DEPLOY_TX", "VITE_SNAPSHOT_URL", "VITE_ALLOWED_MODULES", "VITE_LATE_RATE_TEXT", "VITE_LATE_RATE_MEASURED_AT", "VITE_CARRY_OVER_TEXT", "VITE_CARRY_OVER_MEASURED_AT", "VITE_ARGUS_SITE_URL", "VITE_FEE_BPS", "VITE_MIGRATIONS_EXTRA", "VITE_USDC_MIGRATED", "VITE_OLD_TOKEN_TICKER", "VITE_EXPLORER_URL", "VITE_IMAGE_GATEWAY_URL"] as const;
export type PageEnv = Partial<Record<(typeof PAGE_ENV_KEYS)[number], string>>;

export function buildEnv(): PageEnv {
  const s = (v: unknown) => (typeof v === "string" ? v : undefined);
  return {
    VITE_ARC_RPC_URL: s(import.meta.env.VITE_ARC_RPC_URL),
    VITE_MIGRATION_ADDRESS: s(import.meta.env.VITE_MIGRATION_ADDRESS),
    VITE_MIGRATION_DEPLOY_TX: s(import.meta.env.VITE_MIGRATION_DEPLOY_TX),
    VITE_SNAPSHOT_URL: s(import.meta.env.VITE_SNAPSHOT_URL),
    VITE_ALLOWED_MODULES: s(import.meta.env.VITE_ALLOWED_MODULES),
    VITE_LATE_RATE_TEXT: s(import.meta.env.VITE_LATE_RATE_TEXT),
    VITE_LATE_RATE_MEASURED_AT: s(import.meta.env.VITE_LATE_RATE_MEASURED_AT),
    VITE_CARRY_OVER_TEXT: s(import.meta.env.VITE_CARRY_OVER_TEXT),
    VITE_CARRY_OVER_MEASURED_AT: s(import.meta.env.VITE_CARRY_OVER_MEASURED_AT),
    VITE_ARGUS_SITE_URL: s(import.meta.env.VITE_ARGUS_SITE_URL),
    VITE_FEE_BPS: s(import.meta.env.VITE_FEE_BPS),
    VITE_MIGRATIONS_EXTRA: s(import.meta.env.VITE_MIGRATIONS_EXTRA),
    VITE_USDC_MIGRATED: s(import.meta.env.VITE_USDC_MIGRATED),
    VITE_OLD_TOKEN_TICKER: s(import.meta.env.VITE_OLD_TOKEN_TICKER),
    VITE_EXPLORER_URL: s(import.meta.env.VITE_EXPLORER_URL),
    VITE_IMAGE_GATEWAY_URL: s(import.meta.env.VITE_IMAGE_GATEWAY_URL),
  };
}

/**
 * R9-18: the two re-measured texts are fixed at build time, so each needs the time it was measured, in UTC: `2026-12-01T14:00Z`
 * (seconds optional). Anything else stops the page. Returns unix seconds.
 */
export function measuredAt(name: string, v: string | undefined): number {
  const t = v?.trim();
  if (!t) throw new Error(`${name} is not set at build time: the time the figure was measured, in UTC, like 2026-12-01T14:00Z`);
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?Z$/.exec(t);
  if (!m) throw new Error(`${name} must be a UTC time like 2026-12-01T14:00Z`);
  const [y, mo, d, h, mi, se] = m.slice(1).map((x) => (x === undefined ? 0 : Number(x)));
  const ms = Date.UTC(y, mo - 1, d, h, mi, se);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== h || back.getUTCMinutes() !== mi || se > 59) throw new Error(`${name} isn't a real date and time`);
  return ms / 1000;
}

/** "2026-12-01 14:00 UTC", the form the figure is shown with. */
export function measuredText(seconds: number): string {
  return `${new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * PRD AA4 and §5 step 4 want the late-claim range and the carry-over re-measured at launch (npm run rehearse:live prints both).
 * There is no default: a stale figure shown as current is a wrong promise (page audit round 1, L-2). M1.10, R9-18: each carries the
 * UTC time it was measured, shown next to it, and the page is rebuilt whenever it is re-measured (README.md).
 */

export function readConfig(env: Record<string, string | undefined>): PageConfig {
  const need = (name: string) => {
    const v = env[name]?.trim();
    if (!v) throw new Error(`${name} is not set at build time`);
    return v;
  };
  const migration = need("VITE_MIGRATION_ADDRESS");
  if (!isAddress(migration, { strict: true })) throw new Error("VITE_MIGRATION_ADDRESS isn't an address with a valid checksum");
  const deployTxText = need("VITE_MIGRATION_DEPLOY_TX");
  if (!/^0x[0-9a-fA-F]{64}$/.test(deployTxText)) throw new Error("VITE_MIGRATION_DEPLOY_TX isn't a transaction hash");
  const modulesText = env.VITE_ALLOWED_MODULES?.trim();
  let allowedModules: Address[] | null = null;
  if (modulesText !== undefined && modulesText !== "") {
    allowedModules = modulesText.split(",").map((m) => {
      const a = m.trim();
      if (!isAddress(a, { strict: true })) throw new Error(`VITE_ALLOWED_MODULES has ${a}, which isn't an address with a valid checksum`);
      return getAddress(a);
    });
  }
  const lateRate = need("VITE_LATE_RATE_TEXT");
  const carryOver = need("VITE_CARRY_OVER_TEXT");
  const lateRateMeasuredAt = measuredAt("VITE_LATE_RATE_MEASURED_AT", env.VITE_LATE_RATE_MEASURED_AT);
  const carryOverMeasuredAt = measuredAt("VITE_CARRY_OVER_MEASURED_AT", env.VITE_CARRY_OVER_MEASURED_AT);
  // HH2: the tools' own parser (src/fee.ts): absent is 0; otherwise digits only, 0 to 500. A bad value stops the page like any other.
  const feeBps = feeBpsFromSetting(env.VITE_FEE_BPS, "VITE_FEE_BPS");
  return {
    rpcUrl: need("VITE_ARC_RPC_URL"),
    migration: getAddress(migration),
    snapshotUrl: need("VITE_SNAPSHOT_URL"),
    deployTx: deployTxText.toLowerCase() as Hex,
    allowedModules,
    lateRateText: `${lateRate} (measured ${measuredText(lateRateMeasuredAt)})`,
    carryOverText: `${carryOver} (measured ${measuredText(carryOverMeasuredAt)})`,
    lateRateMeasuredAt,
    carryOverMeasuredAt,
    feeBps,
  };
}

/**
 * Every migration this build lists, migration 1 first: the three keys readConfig already checked, with VITE_USDC_MIGRATED and VITE_OLD_TOKEN_TICKER, then
 * VITE_MIGRATIONS_EXTRA (lib/migrations.ts). A bad entry or a repeated address stops the page with a reason, like any bad setting.
 * Each migration is verified on its own before anything of it is read or shown.
 */
export function readMigrations(env: Record<string, string | undefined>, config: PageConfig): MigrationEntry[] {
  const first: MigrationEntry = { address: config.migration, deployTx: config.deployTx, snapshotUrl: config.snapshotUrl, usdcMigrated: usdcMigratedFrom("VITE_USDC_MIGRATED", env.VITE_USDC_MIGRATED), ticker: tickerFrom("VITE_OLD_TOKEN_TICKER", env.VITE_OLD_TOKEN_TICKER) };
  return migrationList(first, env.VITE_MIGRATIONS_EXTRA);
}
