/**
 * Build-time configuration (PRD v1.9 §9.1). Every value comes from the environment Vite reads at build time; none is typed
 * by a visitor and none can be changed by a URL. A bad value stops the page with a reason rather than guessing.
 */
import { getAddress, isAddress, type Address, type Hex } from "viem";

export interface PageConfig {
  rpcUrl: string;
  migration: Address;
  snapshotUrl: string;
  deployTx: Hex | null;
  /** The plan file's allowedModules, for the team view. null: no list was stated, so every module is flagged. */
  allowedModules: Address[] | null;
  lateRangeText: string;
  carryOverText: string;
}

/** PRD v1.8/v1.9 §4 and AA4: measured in M1.4, to be re-measured at launch. */
export const DEFAULT_LATE_RANGE_TEXT = "about 0.4% to 3.9% of the on-time rate per KAIRO, depending on turnout (measured in M1.4; re-measured at launch)";
export const DEFAULT_CARRY_OVER_TEXT = "about $48k of USDC carries over, re-measured at the snapshot block";

export function readConfig(env: Record<string, string | undefined>): PageConfig {
  const need = (name: string) => {
    const v = env[name]?.trim();
    if (!v) throw new Error(`${name} is not set at build time`);
    return v;
  };
  const migration = need("VITE_MIGRATION_ADDRESS");
  if (!isAddress(migration, { strict: true })) throw new Error("VITE_MIGRATION_ADDRESS isn't an address with a valid checksum");
  const deployTxText = env.VITE_MIGRATION_DEPLOY_TX?.trim();
  if (deployTxText && !/^0x[0-9a-fA-F]{64}$/.test(deployTxText)) throw new Error("VITE_MIGRATION_DEPLOY_TX isn't a transaction hash");
  const modulesText = env.VITE_ALLOWED_MODULES?.trim();
  let allowedModules: Address[] | null = null;
  if (modulesText !== undefined && modulesText !== "") {
    allowedModules = modulesText.split(",").map((m) => {
      const a = m.trim();
      if (!isAddress(a, { strict: true })) throw new Error(`VITE_ALLOWED_MODULES has ${a}, which isn't an address with a valid checksum`);
      return getAddress(a);
    });
  }
  return {
    rpcUrl: need("VITE_ARC_RPC_URL"),
    migration: getAddress(migration),
    snapshotUrl: need("VITE_SNAPSHOT_URL"),
    deployTx: deployTxText ? (deployTxText.toLowerCase() as Hex) : null,
    allowedModules,
    lateRangeText: env.VITE_LATE_RANGE_TEXT?.trim() || DEFAULT_LATE_RANGE_TEXT,
    carryOverText: env.VITE_CARRY_OVER_TEXT?.trim() || DEFAULT_CARRY_OVER_TEXT,
  };
}
