/**
 * The checks on a deployed migration that don't depend on where the runbook has got to. Shared, so that they run before anything
 * irreversible: `plan-step10 --preflight` at step 3 and before step 5, sell-floor at step 6, and plan-step10 again at step 9. If
 * they first ran at step 9, a bad deployment would only be found once the KAIRO was sold and the USDC spent.
 */
import { getAddress, parseAbi, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { withRetry } from "./lib.js";
import { isPinnedMigration, notPinned, readDeploymentProblem } from "./migration-code.js";

const MIGRATION = parseAbi([
  "function owner() view returns (address)",
  "function oldToken() view returns (address)",
  "function quoteToken() view returns (address)",
  "function portal() view returns (address)",
  "function sourcePool() view returns (address)",
  "function poolManager() view returns (address)",
  "function latePenaltyBps() view returns (uint16)",
  "function depositDuration() view returns (uint64)",
  "function claimDuration() view returns (uint64)",
  "function cancelGrace() view returns (uint64)",
]);
const LINE = parseAbi(["function lineControl() view returns (address)", "function safe() view returns (address)"]);
const DAY = 86_400n;
/** Ruling V3's bounds, as in the deploy script. */
const V3_BOUNDS = { depositDuration: [DAY, 60n * DAY], claimDuration: [30n * DAY, 365n * DAY], cancelGrace: [7n * DAY, 90n * DAY] } as const;
/** What R-13's deploy script pins on Arc. Read back here, because the bytecode check masks the immutables. */
const ARC_PINS = { oldToken: getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA"), quoteToken: getAddress("0x3600000000000000000000000000000000000000"), sourcePool: getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db"), poolManager: getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951"), latePenaltyBps: 2500 };

export interface DeployedMigration {
  client: PublicClient;
  chainId: number;
  block: bigint;
  migration: Address;
  deployTx: Hex;
  safe: Address;
  portal: Address;
}

/** The named reason this isn't the migration R-13 and Y7 describe, or null. A failing endpoint throws. */
export async function migrationProblem(m: DeployedMigration): Promise<string | null> {
  const { client, chainId, block, migration, deployTx, safe, portal: statedPortal } = m;
  if (!isPinnedMigration(await withRetry(() => client.getCode({ address: migration, blockNumber: block })))) return `MIGRATION_CODE: ${notPinned(migration)}`;
  const deployProblem = await readDeploymentProblem(client, deployTx, migration, block);
  if (deployProblem) return `MIGRATION_PROVENANCE: ${deployProblem}. A contract with the right runtime and the wrong init code can hold any storage`;
  const read = <T>(address: Address, abi: Abi, functionName: string) => withRetry(() => client.readContract({ address, abi, functionName: functionName as never, blockNumber: block }) as Promise<T>);
  const [owner, portal] = await Promise.all([read<Address>(migration, MIGRATION, "owner"), read<Address>(migration, MIGRATION, "portal")]);
  if (getAddress(owner) !== safe) return `OWNER_NOT_SAFE: the migration's owner is ${owner}, and --safe says ${safe}`;
  if (getAddress(portal) !== statedPortal) return `PORTAL_MISMATCH: the migration's portal() is ${portal}, and --portal says ${statedPortal}`;
  if (chainId !== 5042) return null;

  const [oldToken, quoteToken, sourcePool, poolManager, penalty] = await Promise.all([read<Address>(migration, MIGRATION, "oldToken"), read<Address>(migration, MIGRATION, "quoteToken"), read<Address>(migration, MIGRATION, "sourcePool"), read<Address>(migration, MIGRATION, "poolManager"), read<number>(migration, MIGRATION, "latePenaltyBps")]);
  const wrong = [getAddress(oldToken) !== ARC_PINS.oldToken && `oldToken ${oldToken}`, getAddress(quoteToken) !== ARC_PINS.quoteToken && `quoteToken ${quoteToken}`, getAddress(sourcePool) !== ARC_PINS.sourcePool && `sourcePool ${sourcePool}`, getAddress(poolManager) !== ARC_PINS.poolManager && `poolManager ${poolManager}`, penalty !== ARC_PINS.latePenaltyBps && `latePenaltyBps ${penalty}`].filter(Boolean);
  if (wrong.length > 0) return `MIGRATION_IMMUTABLES: not what R-13 and Y6 pin on Arc: ${wrong.join(", ")}`;
  for (const [name, [min, max]] of Object.entries(V3_BOUNDS)) {
    const value = await read<bigint>(migration, MIGRATION, name);
    if (value < min || value > max) return `MIGRATION_IMMUTABLES: ${name} ${value} is outside ruling V3's ${min} to ${max}. A short claim window burns claims early`;
  }
  // Y7: the owner is the Portal 9 admin Safe, and only that Safe. `safe` is an immutable (src/base/ArgusV6SafeOwned.sol:14).
  const lineControl = await read<Address>(portal, LINE, "lineControl");
  const lineSafe = await read<Address>(lineControl, LINE, "safe");
  if (getAddress(lineSafe) !== getAddress(owner)) return `OWNER_NOT_LINE_SAFE: the Portal's admin Safe is ${lineSafe}, and the migration's owner is ${owner}. Y7 says they're the same`;
  return null;
}
