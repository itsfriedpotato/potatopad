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
/**
 * R10-21: on Arc the three durations are the PRD's exactly, as the deploy script pins them (R9-08: ARC_DEPOSIT_DURATION,
 * ARC_CLAIM_DURATION, ARC_CANCEL_GRACE in contracts-migrate/script/DeployArgusMigration.s.sol). A value inside V3's bounds can still be
 * a typo (15 days). A unit test holds these equal to the script's.
 */
export const ARC_DURATIONS = { depositDuration: 1_209_600n, claimDuration: 7_776_000n, cancelGrace: 2_592_000n } as const;
/**
 * What R-13's deploy script pins on Arc. Read back here, because the bytecode check masks the immutables. poolManager is Arc's v4
 * PoolManager, which the deploy script still requires the pinned Portal to answer; since HH5 the migration stores no copy of it (its
 * swaps are gone), so it is no longer read from the migration.
 */
export const ARC_PINS = { oldToken: getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA"), quoteToken: getAddress("0x3600000000000000000000000000000000000000"), sourcePool: getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db"), poolManager: getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951"), latePenaltyBps: 2500 };

/**
 * The Portal 9 line on Arc (PRD v1.9 DD2, O10). It must equal ARC_PORTAL in script/DeployArgusMigration.s.sol, and a unit test holds
 * the two together. Its live runtime is contracts-portal9 at da459cd1 outside solc's metadata
 * (contracts-migrate/test/fork/LivePortal9.fork.t.sol, test_livePortal_isThePinnedBuild).
 */
export const ARC_PORTAL: Address = getAddress("0x4B3E00D773BF865804acDb956aFB5993285d50EB");

/**
 * The Portal 9 admin Safe, the migration's only owner on Arc (PRD v1.9 DD2, O6; Y7). It must equal ARC_OWNER_SAFE in the deploy script,
 * and a unit test holds the two together. On chain 5042 every tool refuses any other Safe, and a line that names any other.
 */
export const ARC_OWNER_SAFE: Address = getAddress("0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB");

/** Why this Portal isn't the pinned one, or null. */
export function portalPinProblem(portal: Address, pin: Address): string | null {
  return getAddress(portal) !== getAddress(pin) ? `PORTAL_NOT_PINNED: the migration's Portal is ${portal}, and Arc's Portal 9 line is ${pin}` : null;
}

/** Why this Safe isn't the pinned one, or null (DD2). */
export function safePinProblem(safe: Address, pin: Address): string | null {
  return getAddress(safe) !== getAddress(pin) ? `SAFE_NOT_PINNED: the Safe is ${safe}, and Arc's pinned owner Safe is ${pin} (PRD v1.9 DD2)` : null;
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
  // DD2: on Arc, the pinned Safe and the pinned Portal before anything else, so the reason names the pin.
  if (chainId === 5042) {
    const pinned = safePinProblem(safe, ARC_OWNER_SAFE) ?? portalPinProblem(statedPortal, ARC_PORTAL);
    if (pinned) return pinned;
  }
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
  const immutables = await arcImmutablesProblem(read, migration);
  if (immutables) return immutables;
  // Y7: the owner is the Portal 9 admin Safe, and only that Safe. `safe` is an immutable (src/base/ArgusV6SafeOwned.sol:14). DD2: the
  // live line must report the pinned Safe itself, not only agree with the owner.
  const lineControl = await read<Address>(portal, LINE, "lineControl");
  const lineSafe = await read<Address>(lineControl, LINE, "safe");
  if (getAddress(lineSafe) !== ARC_OWNER_SAFE) return `LINE_SAFE_NOT_PINNED: the live line's admin Safe is ${lineSafe}, and the pinned owner Safe is ${ARC_OWNER_SAFE} (PRD v1.9 DD2)`;
  if (getAddress(lineSafe) !== getAddress(owner)) return `OWNER_NOT_LINE_SAFE: the Portal's admin Safe is ${lineSafe}, and the migration's owner is ${owner}. Y7 says they're the same`;
  return null;
}

type Read = <T>(address: Address, abi: Abi, functionName: string) => Promise<T>;

/** On Arc: every immutable R-13 and Y6 pin, and V3's duration bounds. */
async function arcImmutablesProblem(read: Read, migration: Address): Promise<string | null> {
  const [oldToken, quoteToken, sourcePool, penalty] = await Promise.all([read<Address>(migration, MIGRATION, "oldToken"), read<Address>(migration, MIGRATION, "quoteToken"), read<Address>(migration, MIGRATION, "sourcePool"), read<number>(migration, MIGRATION, "latePenaltyBps")]);
  const wrong = [getAddress(oldToken) !== ARC_PINS.oldToken && `oldToken ${oldToken}`, getAddress(quoteToken) !== ARC_PINS.quoteToken && `quoteToken ${quoteToken}`, getAddress(sourcePool) !== ARC_PINS.sourcePool && `sourcePool ${sourcePool}`, penalty !== ARC_PINS.latePenaltyBps && `latePenaltyBps ${penalty}`].filter(Boolean);
  if (wrong.length > 0) return `MIGRATION_IMMUTABLES: not what R-13 and Y6 pin on Arc: ${wrong.join(", ")}`;
  for (const [name, [min, max]] of Object.entries(V3_BOUNDS)) {
    const value = await read<bigint>(migration, MIGRATION, name);
    if (value < min || value > max) return `MIGRATION_IMMUTABLES: ${name} ${value} is outside ruling V3's ${min} to ${max}. A short claim window burns claims early`;
    const pin = ARC_DURATIONS[name as keyof typeof ARC_DURATIONS];
    if (value !== pin) return `MIGRATION_IMMUTABLES: ${name} ${value} is not the ${pin} s the deploy script pins on Arc (R9-08, R10-21: 14, 90 and 30 days)`;
  }
  return null;
}

/**
 * The contract itself, without the owner (page audit round 3, M-1): the pinned runtime, its provenance from the pinned creation code,
 * its Portal the pinned one, and on Arc every immutable and V3's bounds. These make the contract safe to call at all. The owner, a
 * pending owner and the line's Safe are migrationProblem's; a holder page still offers claim, refund and cancelStale when only those
 * fail, because none of the three gives the owner anything.
 */
export async function contractProblem(m: Omit<DeployedMigration, "safe" | "portal">): Promise<string | null> {
  const { client, chainId, block, migration, deployTx } = m;
  if (!isPinnedMigration(await withRetry(() => client.getCode({ address: migration, blockNumber: block })))) return `MIGRATION_CODE: ${notPinned(migration)}`;
  const deployProblem = await readDeploymentProblem(client, deployTx, migration, block);
  if (deployProblem) return `MIGRATION_PROVENANCE: ${deployProblem}. A contract with the right runtime and the wrong init code can hold any storage`;
  const read: Read = <T>(address: Address, abi: Abi, functionName: string) => withRetry(() => client.readContract({ address, abi, functionName: functionName as never, blockNumber: block }) as Promise<T>);
  const portal = await read<Address>(migration, MIGRATION, "portal");
  if (chainId !== 5042) return null;
  return portalPinProblem(portal, ARC_PORTAL) ?? (await arcImmutablesProblem(read, migration));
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
    `  claimDuration ${days(claim)}. PRD: 90 days.${chainId === 5042 ? " On Arc the tools refuse any other value (R10-21), as the deploy script does." : " Off Arc ruling V3 only bounds it to 30 to 365, so nothing here refuses a wrong value inside that."}`,
    `  cancelGrace ${days(grace)}. PRD: 30 days.`,
    `  Portal ${portal}.`,
  ];
  if (chainId === 5042) lines.push(`  Pinned (PRD v1.9 DD2): Portal ${ARC_PORTAL}, owner Safe ${ARC_OWNER_SAFE}.`);
  return lines;
}
