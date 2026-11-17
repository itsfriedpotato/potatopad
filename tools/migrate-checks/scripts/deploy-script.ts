/**
 * Deploys ArgusMigration through script/DeployArgusMigration.s.sol's chain-5042 path (forge script), broadcast to a LOCAL fork only.
 * Shared by rehearse:live (DD4) and migrate-web's demo (M1.9, EE2), so both run the one deploy path launch day uses.
 *
 * The owner is the pinned Safe and the Portal the pinned Portal (DD2): the script itself refuses anything else on 5042. A fork run's
 * broadcast record goes to a temporary folder (FOUNDRY_BROADCAST), never to contracts-migrate/broadcast/, where the real deploy's
 * record lives (tools audit round 1, L-4). Not covered (page audit M1.9 round 3, L-2): forge still writes the run's sensitive half to
 * contracts-migrate/cache/DeployArgusMigration.s.sol/5042/, as it did before M1.9. After a real deploy, copy that folder aside before any
 * fork run (rehearse:live, npm run demo) if you will need `forge script --resume` or its cache.
 *
 * The RPC passed here must be a local fork (a loopback URL): this refuses anything else, since --broadcast sends what it simulates.
 */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress, type Address, type Hex } from "viem";
import { ARC_OWNER_SAFE, ARC_PORTAL } from "../src/migration-checks.js";
import { scrubbedEnv } from "../src/rpc-relay.js";

export const CONTRACTS = resolve(dirname(fileURLToPath(import.meta.url)), "../../../contracts-migrate");
export const KAIRO = getAddress("0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA");
export const KAIRO_POOL = getAddress("0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db");
export const USDC = getAddress("0x3600000000000000000000000000000000000000");
export const DEPLOYER = getAddress("0x000000000000000000000000000000000000de91");

/** The script's environment for the KAIRO migration (PRD v1.9 §2.1: durations in seconds), with overrides. */
export function scriptEnv(o: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { ...scrubbedEnv(), MIGRATE_OLD_TOKEN: KAIRO, MIGRATE_OWNER: ARC_OWNER_SAFE, MIGRATE_OWNER_SAFE: ARC_OWNER_SAFE, MIGRATE_QUOTE_TOKEN: USDC, MIGRATE_SOURCE_POOL: KAIRO_POOL, MIGRATE_PORTAL: ARC_PORTAL, MIGRATE_DEPOSIT_DURATION: "1209600", MIGRATE_CLAIM_DURATION: "7776000", MIGRATE_LATE_PENALTY_BPS: "2500", MIGRATE_CANCEL_GRACE: "2592000", MIGRATE_DEPLOYER: DEPLOYER, ...o };
}

function assertLocal(rpcUrl: string) {
  const host = new URL(rpcUrl).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("deploy-script: refusing a non-loopback RPC; this only ever broadcasts to a local fork");
}

/** forge script, simulated (broadcast false) or broadcast to the local fork with the deployer unlocked (arc-anvil --auto-impersonate). */
export function forgeScript(rpcUrl: string, env: NodeJS.ProcessEnv, broadcast: boolean): SpawnSyncReturns<string> {
  assertLocal(rpcUrl);
  return spawnSync("forge", ["script", "script/DeployArgusMigration.s.sol:DeployArgusMigration", "--rpc-url", rpcUrl, "--sender", DEPLOYER, ...(broadcast ? ["--broadcast", "--unlocked", "--slow"] : [])], { cwd: CONTRACTS, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

export interface ScriptDeployment {
  migration: Address;
  deployTx: Hex;
  /** forge's own output, for a caller that checks the script's pass line. */
  output: SpawnSyncReturns<string>;
  /** forge's run-latest.json for the fork, read from the temporary broadcast folder. */
  run: { transactions: Array<{ contractAddress: string; hash: string }> };
}

/**
 * Runs `fn` with forge's broadcast directory pointed at a fresh temporary folder (FOUNDRY_BROADCAST), and returns the fork run's record
 * from there. The real record in contracts-migrate/broadcast/ is never moved, renamed or deleted (page audit M1.9 round 2, L-1 to L-3:
 * moving it aside broke on a fresh clone, couldn't survive every signal, and could delete a real deploy's record written meanwhile).
 */
export function withForkBroadcast<T>(fn: (env: NodeJS.ProcessEnv, record: () => ScriptDeployment["run"]) => T, env: NodeJS.ProcessEnv = scriptEnv()): T {
  const dir = mkdtempSync(join(tmpdir(), "argus-migrate-fork-broadcast-"));
  try {
    const record = () => JSON.parse(readFileSync(join(dir, "DeployArgusMigration.s.sol/5042/run-latest.json"), "utf8")) as ScriptDeployment["run"];
    return fn({ ...env, FOUNDRY_BROADCAST: dir }, record);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Broadcasts the script to the local fork; the real broadcast record is untouched. Throws if the script didn't deploy. */
export function deployThroughScript(rpcUrl: string, env: NodeJS.ProcessEnv = scriptEnv()): ScriptDeployment {
  return withForkBroadcast((forkEnv, record) => {
    const output = forgeScript(rpcUrl, forkEnv, true);
    if (output.status !== 0 || !/simulated deployment at/.test(output.stdout)) {
      throw new Error(`the deploy script didn't deploy (exit ${output.status}):\n${(output.stdout + output.stderr).replace(/https?:\/\/(?!127\.0\.0\.1)\S+/g, "<url>").slice(-4000)}`);
    }
    const run = record();
    return { migration: getAddress(run.transactions[0].contractAddress), deployTx: run.transactions[0].hash as Hex, output, run };
  }, env);
}
