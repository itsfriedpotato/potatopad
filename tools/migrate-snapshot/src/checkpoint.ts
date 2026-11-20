/**
 * HH3 (owner ruling 2026-11-20): builds one eligibility root (a balance checkpoint) for ArgusMigration.addEligibilityRoot. Read-only.
 *
 *   ARC_RPC_URL=... npx tsx src/checkpoint.ts --snapshot <snapshot folder> --migration 0x... --block N --out <folder> \
 *       [--root-index 0] [--chunk 10000] [--other-lp include|exclude] [--ack-pool-unexplained-raw N]
 *
 * Every address in the folder's snapshot.csv gets a leaf, a zero one too, so no absence ever needs proving: its amount is what the
 * snapshot's own credit rules (credit.ts computeCredits, the same code the snapshot ran: wallet balance plus valued LP positions, the
 * same exclusions, refusals and dEaD rule) credit it with at the END of --block, plus deposited(a) + lateDeposited(a) read from the
 * migration at that block. A late claim is then held to min(snapshot amount, every checkpoint amount) less what it has deposited.
 * Addresses the run credits that aren't in snapshot.csv get no leaf (they can't late-claim); their count is printed.
 *
 * The run's configuration is the snapshot folder's (config.json, else rebuilt from proofs.json). --other-lp is taken from the folder;
 * it may be given only when the folder recorded "none" and other LPs now hold some. --ack-pool-unexplained-raw is this block's own
 * figure, never the snapshot's, since the pool's account is read again here.
 *
 * Exit codes: 0 ok; 1 bad input (a flag, ARC_RPC_URL unset, a block past the head or before the snapshot block, an unreadable or
 * inconsistent snapshot folder) or an unexpected error; 2 an RPC failure, a replay inconsistency, or the chain disagreeing with the
 * folder (CHAIN_MISMATCH, MIGRATION_MISMATCH, ROOT_INDEX_MISMATCH, MIGRATION_NOT_DEPLOYED, BLOCK_HASH); 3 a self-check failed; 4 a
 * decision is needed (--other-lp). The RPC URL comes only from the environment and is never printed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createPublicClient, getAddress, http, isAddress, parseAbi, type Address, type PublicClient } from "viem";
import { buildCheckpoint, FolderError, parseSnapshotFolder } from "./checkpoint-lib.js";
import { computeCredits, mcRead, RPC_BATCH } from "./credit.js";
import { checkedBatchFetch, DecisionNeeded, normaliseRaw, ReplayError, safeMessage, SelfCheckError, withRetry } from "./lib.js";

const MIGRATION = parseAbi([
  "function oldToken() view returns (address)",
  "function snapshotBlock() view returns (uint64)",
  "function merkleRoot() view returns (bytes32)",
  "function eligibilityRootCount() view returns (uint256)",
  "function deposited(address) view returns (uint256)",
  "function lateDeposited(address) view returns (uint256)",
]);

function fail(code: number, message: string): never {
  console.error(`ERROR: ${message}`);
  process.exit(code);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      snapshot: { type: "string" },
      migration: { type: "string" },
      block: { type: "string" },
      "root-index": { type: "string", default: "0" },
      out: { type: "string" },
      chunk: { type: "string", default: "10000" },
      "other-lp": { type: "string" },
      "ack-pool-unexplained-raw": { type: "string" },
    },
  });
  const rpcUrl = process.env.ARC_RPC_URL;
  if (!rpcUrl) fail(1, "ARC_RPC_URL is not set");
  if (!values.snapshot || !values.migration || !values.block || !values.out) fail(1, "--snapshot, --migration, --block and --out are required");
  if (!isAddress(values.migration, { strict: true })) fail(1, "--migration must be an address");
  const migration = getAddress(values.migration);
  if (!/^\d+$/.test(values.block)) fail(1, "--block must be a block number");
  const checkpointBlock = BigInt(values.block);
  if (!/^\d+$/.test(values["root-index"]!)) fail(1, "--root-index must be a whole number");
  const rootIndex = BigInt(values["root-index"]!);
  if (!/^\d+$/.test(values.chunk!) || BigInt(values.chunk!) <= 0n) fail(1, "--chunk must be positive");
  const chunk = BigInt(values.chunk!);
  const ackRaw = values["ack-pool-unexplained-raw"];
  const ackText = ackRaw === undefined ? undefined : normaliseRaw(ackRaw);
  if (ackText === null) fail(1, "--ack-pool-unexplained-raw must be digits only");
  const flagDecision = values["other-lp"];
  if (flagDecision !== undefined && flagDecision !== "include" && flagDecision !== "exclude") fail(1, "--other-lp must be include or exclude");

  const dir = values.snapshot;
  const file = (f: string) => join(dir, f);
  for (const f of ["snapshot.csv", "proofs.json"]) if (!existsSync(file(f))) fail(1, `${file(f)} doesn't exist: --snapshot must be the folder the snapshot command wrote`);
  let folder: ReturnType<typeof parseSnapshotFolder>;
  try {
    folder = parseSnapshotFolder({ snapshotCsv: readFileSync(file("snapshot.csv"), "utf8"), proofsJson: readFileSync(file("proofs.json"), "utf8"), configJson: existsSync(file("config.json")) ? readFileSync(file("config.json"), "utf8") : null });
  } catch (error) {
    if (error instanceof FolderError) fail(1, `the snapshot folder ${dir}: ${error.message}`);
    throw error;
  }
  const cfg = folder.config;
  if (cfg.otherLp !== "none" && flagDecision !== undefined && flagDecision !== cfg.otherLp) fail(1, `the snapshot recorded --other-lp ${cfg.otherLp}, and a checkpoint applies the snapshot's rules: --other-lp ${flagDecision} would change them`);
  const decision = cfg.otherLp === "none" ? (flagDecision as "include" | "exclude" | undefined) : cfg.otherLp;
  if (checkpointBlock < folder.snapshotBlock) fail(1, `CHECKPOINT_BEFORE_SNAPSHOT: --block ${checkpointBlock} is before the snapshot block ${folder.snapshotBlock}, which the contract refuses (CheckpointBeforeSnapshot)`);

  const client = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const batchClient = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 120_000, batch: { batchSize: RPC_BATCH, wait: 0 }, fetchFn: checkedBatchFetch() }) }) as PublicClient;
  const latest = await withRetry("getBlockNumber", () => client.getBlockNumber());
  if (checkpointBlock > latest) fail(1, `checkpoint block ${checkpointBlock} is beyond the chain head ${latest}`);
  if (checkpointBlock >= latest) console.warn(`WARNING: the checkpoint block ${checkpointBlock} is the head: addEligibilityRoot refuses a block that isn't already past (CheckpointNotPast) until another block is mined`);
  const chainId = await withRetry("getChainId", () => client.getChainId());
  if (chainId !== folder.chainId) throw new ReplayError(`CHAIN_MISMATCH: the endpoint is chain ${chainId}, and the snapshot folder is chain ${folder.chainId}`);
  const block = await withRetry(`getBlock ${checkpointBlock}`, () => client.getBlock({ blockNumber: checkpointBlock }));
  if (!block?.hash || block.number !== checkpointBlock) throw new ReplayError(`BLOCK_HASH: the hash of block ${checkpointBlock} can't be read`);
  const checkpointBlockHash = block.hash;

  // The migration at the head must be the one this snapshot opened, and the root's index must be the next one.
  const head = { blockNumber: latest };
  const readHead = <T>(functionName: "oldToken" | "snapshotBlock" | "merkleRoot" | "eligibilityRootCount") => withRetry(`${functionName} ${migration}`, () => client.readContract({ address: migration, abi: MIGRATION, functionName, ...head }) as Promise<T>);
  const migrationCode = await withRetry(`getCode ${migration}`, () => client.getCode({ address: migration, ...head }));
  if (!migrationCode || migrationCode === "0x") throw new ReplayError(`MIGRATION_MISMATCH: ${migration} has no code at the head (block ${latest})`);
  const [oldToken, onChainSnapshotBlock, merkleRoot, count] = await Promise.all([readHead<Address>("oldToken"), readHead<bigint>("snapshotBlock"), readHead<string>("merkleRoot"), readHead<bigint>("eligibilityRootCount")]);
  const mismatches: string[] = [];
  if (getAddress(oldToken) !== folder.token) mismatches.push(`oldToken() is ${getAddress(oldToken)}, and the snapshot's token is ${folder.token}`);
  if (BigInt(onChainSnapshotBlock) !== folder.snapshotBlock) mismatches.push(`snapshotBlock() is ${onChainSnapshotBlock}, and the snapshot's block is ${folder.snapshotBlock}`);
  if (merkleRoot.toLowerCase() !== folder.snapshotRoot.toLowerCase()) mismatches.push(`merkleRoot() is ${merkleRoot}, and the snapshot's root is ${folder.snapshotRoot}`);
  if (mismatches.length > 0) throw new ReplayError(`MIGRATION_MISMATCH at the head (block ${latest}): ${mismatches.join("; ")}`);
  if (count !== rootIndex) throw new ReplayError(`ROOT_INDEX_MISMATCH: --root-index ${rootIndex}, and the migration has ${count} eligibility roots, so the next root gets index ${count}. Each leaf commits to its index, so a root built for another index can never verify`);
  const atCheckpoint = await withRetry(`getCode ${migration} ${checkpointBlock}`, () => client.getCode({ address: migration, blockNumber: checkpointBlock }));
  if (!atCheckpoint || atCheckpoint === "0x") throw new ReplayError(`MIGRATION_NOT_DEPLOYED: ${migration} has no code at block ${checkpointBlock}, so deposited and lateDeposited can't be read there`);
  console.log(`checkpoint ${rootIndex} of ${migration} at block ${checkpointBlock} (${checkpointBlockHash}); snapshot block ${folder.snapshotBlock}, root ${folder.snapshotRoot}, ${folder.accounts.length} accounts${folder.configFingerprint ? `, config ${folder.configFingerprint}` : ", config rebuilt from proofs.json (no config.json)"}`);

  const c = await computeCredits({
    client,
    batchClient,
    chainId,
    token: folder.token,
    block: checkpointBlock,
    latest,
    creationBlock: cfg.creationBlock,
    chunk,
    exclusions: cfg.exclusions,
    lpPool: cfg.lpPool,
    positionManager: cfg.positionManager,
    decision,
    ackUnexplained: ackText === undefined ? undefined : BigInt(ackText),
  });
  const credited = new Map(c.parts.included);

  // deposited + lateDeposited for every account, through the same Multicall3 batcher, at the checkpoint block.
  const accounts = folder.accounts.map(([a]) => a);
  const reads = await Promise.all(accounts.flatMap((a) => [withRetry(`deposited ${a}`, mcRead<bigint>(c.mc, migration, MIGRATION, "deposited", [a])), withRetry(`lateDeposited ${a}`, mcRead<bigint>(c.mc, migration, MIGRATION, "lateDeposited", [a]))]));
  const deposits = new Map(accounts.map((a, i) => [a, { deposited: reads[2 * i], lateDeposited: reads[2 * i + 1] }] as const));
  const depositedTotal = reads.reduce((s, v) => s + v, 0n);

  const cp = buildCheckpoint({ chainId, token: folder.token, migration, rootIndex, checkpointBlock, checkpointBlockHash, snapshotRoot: folder.snapshotRoot, snapshotBlock: folder.snapshotBlock, configFingerprint: folder.configFingerprint, accounts, credited, deposits });
  mkdirSync(values.out, { recursive: true });
  for (const [name, text] of Object.entries(cp.files)) writeFileSync(join(values.out, name), text);

  console.log(`root:               ${cp.root}`);
  console.log(`root index:         ${rootIndex}`);
  console.log(`accounts:           ${cp.amounts.length} (every snapshot.csv address), ${cp.zeroCount} at 0`);
  console.log(`total:              ${cp.totalAmount} (of which deposited + lateDeposited ${depositedTotal})`);
  console.log(`ignored:            ${cp.ignored} addresses credited at block ${checkpointBlock} that aren't in snapshot.csv (no leaf: they can't late-claim)`);
  console.log(`other LP decision:  ${c.recorded}`);
  console.log(`written:            ${["checkpoint.csv", "root.txt", "proofs.json", "manifest.json"].map((f) => join(values.out!, f)).join(", ")}`);
  console.log(`upload (the Safe):  addEligibilityRoot(${cp.root}, ${checkpointBlock})`);
}

main().catch((error) => {
  if (error instanceof ReplayError) fail(2, error.message);
  if (error instanceof SelfCheckError) fail(3, error.message);
  if (error instanceof DecisionNeeded) fail(4, error.message);
  fail(1, safeMessage(error));
});
