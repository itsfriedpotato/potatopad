/**
 * Deploys ArgusMigration through script/DeployArgusMigration.s.sol's chain-5042 path (forge script), broadcast to a LOCAL fork only.
 * Shared by rehearse:live (DD4) and migrate-web's demo (M1.9, EE2), so both run the one deploy path launch day uses.
 *
 * The owner is the pinned Safe and the Portal the pinned Portal (DD2): the script itself refuses anything else on 5042. Forge writes the
 * broadcast where the real deploy's record lives (contracts-migrate/broadcast/DeployArgusMigration.s.sol/5042). Any real record is moved
 * aside first and put back after (tools audit round 1, L-4), so a fork run never overwrites it.
 *
 * The RPC passed here must be a local fork (a loopback URL): this refuses anything else, since --broadcast sends what it simulates.
 */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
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
  /** forge's run-latest.json for the fork, read before the real record was put back. */
  run: { transactions: Array<{ contractAddress: string; hash: string }> };
}

/** Broadcasts the script to the local fork, keeping any real 5042 broadcast record untouched. Throws if the script didn't deploy. */
export function deployThroughScript(rpcUrl: string, env: NodeJS.ProcessEnv = scriptEnv()): ScriptDeployment {
  const broadcastDir = join(CONTRACTS, "broadcast/DeployArgusMigration.s.sol/5042");
  const kept = `${broadcastDir}.kept-by-fork-run-${process.pid}`;
  if (existsSync(broadcastDir)) renameSync(broadcastDir, kept);
  try {
    const output = forgeScript(rpcUrl, env, true);
    if (output.status !== 0 || !/simulated deployment at/.test(output.stdout)) {
      throw new Error(`the deploy script didn't deploy (exit ${output.status}):\n${(output.stdout + output.stderr).replace(/https?:\/\/(?!127\.0\.0\.1)\S+/g, "<url>").slice(-4000)}`);
    }
    const run = JSON.parse(readFileSync(join(broadcastDir, "run-latest.json"), "utf8")) as ScriptDeployment["run"];
    return { migration: getAddress(run.transactions[0].contractAddress), deployTx: run.transactions[0].hash as Hex, output, run };
  } finally {
    rmSync(broadcastDir, { recursive: true, force: true });
    if (existsSync(kept)) renameSync(kept, broadcastDir);
  }
}
