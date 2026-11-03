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
  "function pendingOwner() view returns (address)",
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
const SUMMARY = parseAbi(["function phase() view returns (uint8)", ...(["owner", "oldToken", "quoteToken", "sourcePool", "portal"].map((n) => `function ${n}() view returns (address)`) as never[]), "function pendingOwner() view returns (address)", "function latePenaltyBps() view returns (uint16)", "function depositDuration() view returns (uint64)", "function claimDuration() view returns (uint64)", "function cancelGrace() view returns (uint64)"]) as Abi;
const LINE = parseAbi(["function lineControl() view returns (address)", "function safe() view returns (address)"]);
const DAY = 86_400n;
/** Ruling V3's bounds, as in the deploy script. */
const V3_BOUNDS = { depositDuration: [DAY, 60n * DAY], claimDuration: [30n * DAY, 365n * DAY], cancelGrace: [7n * DAY, 90n * DAY] } as const;
/** What R-13's deploy script pins on Arc. Read back here, because the bytecode check masks the immutables. */
const ARC_PINS = { oldToken: getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA"), quoteToken: getAddress("0x3600000000000000000000000000000000000000"), sourcePool: getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db"), poolManager: getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951"), latePenaltyBps: 2500 };

/**
 * The Portal 9 line on Arc. It must equal ARC_PORTAL in script/DeployArgusMigration.s.sol, and a unit test holds the two together.
 * While it's null (O6 is open), a Portal is only ever compared to what the migration names, so a stub could answer lineControl().safe():
 * the tools say so in their output. Setting it is a launch gate.
 */
export const ARC_PORTAL: Address | null = null;

/** Why this Portal isn't the pinned one, or null. With no pin there's nothing to compare. */
export function portalPinProblem(portal: Address, pin: Address | null): string | null {
  return pin !== null && getAddress(portal) !== getAddress(pin) ? `PORTAL_NOT_PINNED: the migration's Portal is ${portal}, and Arc's Portal 9 line is ${pin}` : null;
}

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
  // Y7: the Safe only. Once accepted, a pending owner can withdraw every deposit to itself.
  const pending = await read<Address>(migration, MIGRATION, "pendingOwner");
  if (BigInt(pending) !== 0n) return `PENDING_OWNER: ${pending} can accept ownership of this migration at any time, and could then withdraw the deposits to itself. Y7 says the owner is the Safe and only the Safe. Clear it first: the Safe calls transferOwnership(address(0))`;
  // A tool's --block must not read past one set since: this is the one thing here that an old read could miss for good.
  const pendingNow = await withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: "pendingOwner" }));
  if (BigInt(pendingNow) !== 0n) return `PENDING_OWNER: ${pendingNow} can accept ownership of this migration at the head, whatever block this read is from. Y7 says the owner is the Safe and only the Safe. Clear it first: the Safe calls transferOwnership(address(0))`;
  if (getAddress(portal) !== statedPortal) return `PORTAL_MISMATCH: the migration's portal() is ${portal}, and --portal says ${statedPortal}`;
  if (chainId !== 5042) return null;

  const pinProblem = portalPinProblem(portal, ARC_PORTAL);
  if (pinProblem) return pinProblem;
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

const days = (seconds: bigint) => `${seconds} s, ${Number(seconds) / 86_400} days`;

/**
 * Every immutable, the phase and the owner, for signers to read against the plan. V3's bounds allow a 30-day claim window, and the plan
 * says 90: a bound can't see that, and only someone reading the number can. Also says what the Portal check can't prove.
 */
export async function migrationSummary(m: Pick<DeployedMigration, "client" | "chainId" | "block" | "migration">): Promise<string[]> {
  const { client, chainId, block, migration } = m;
  const read = <T>(functionName: string) => withRetry(() => client.readContract({ address: migration, abi: SUMMARY, functionName: functionName as never, blockNumber: block }) as Promise<T>);
  const [phase, owner, pendingOwner, oldToken, quoteToken, sourcePool, portal, penalty, deposit, claim, grace] = await Promise.all([read<number>("phase"), read<Address>("owner"), read<Address>("pendingOwner"), read<Address>("oldToken"), read<Address>("quoteToken"), read<Address>("sourcePool"), read<Address>("portal"), read<number>("latePenaltyBps"), read<bigint>("depositDuration"), read<bigint>("claimDuration"), read<bigint>("cancelGrace")]);
  const lines = [
    `MIGRATION ${migration}, phase ${phase} (0 Created, 1 Open, 2 Withdrawn, 3 Claiming, 4 Burned, 5 Cancelled). Check every line against the plan (W7):`,
    `  owner ${owner}, pendingOwner ${pendingOwner}, oldToken ${oldToken}, quoteToken ${quoteToken}, sourcePool ${sourcePool}`,
    `  latePenaltyBps ${penalty}. PRD: 2500.`,
    `  depositDuration ${days(deposit)}. PRD: 14 days.`,
    `  claimDuration ${days(claim)}. PRD: 90 days. Ruling V3 only bounds it to 30 to 365, so nothing here refuses a wrong value inside that.`,
    `  cancelGrace ${days(grace)}. PRD: 30 days.`,
    `  Portal ${portal}.`,
  ];
  if (chainId === 5042 && ARC_PORTAL === null) lines.push("  THE PORTAL IS NOT PINNED (O6). Check this address against Portal 9's deployment record: this tool can only compare it to what the migration names, and a stub could answer the admin-Safe check.");
  return lines;
}
