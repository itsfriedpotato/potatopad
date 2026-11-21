/**
 * HH3 (M, 2026-11-20; PRD v2.1), runbook step 6a: the pre-sign check for the Safe's addEligibilityRoot, the balance checkpoint that caps
 * every late claim (Review 10's C1). Read-only: every send goes to a local fork.
 *
 *   ARC_RPC_URL=... npx tsx src/eligibility-root.ts --migration 0x.. --migration-deploy-tx 0x.. --safe 0x.. --portal 0x.. \
 *       --checkpoint <folder from tools/migrate-snapshot checkpoint> --snapshot <the snapshot's proofs.json> --plan plan.json \
 *       --sale-tx 0x.. [--previous <earlier checkpoint folder>]... (--json root-tx.json | --verify-tx proposed.json) [--block N]
 *
 * It holds the checkpoint file to itself (its root rebuilds from every leaf, every proof verifies, the tag is the contract's) and to the
 * chain: the migration is the pinned code from the pinned creation (as every tool checks), Withdrawn or Claiming before burnAt, its old
 * token, snapshot root and block are the file's, the file's rootIndex is the migration's eligibilityRootCount(), and the checkpoint
 * block's hash is the chain's. Every snapshot address has a leaf (zero allowed), and every amount is at least what the address had
 * deposited at that block. HH6: every checkpoint is built at the Safe's sale (--sale-tx: the owner's KAIRO to sourcePool, with the
 * deposits withdrawn in it or before it, src/eligibility.ts saleProblem): the file's saleTx, its first log index and its block must be the receipt's. No leaf is above its snapshot balance
 * or its amount in any earlier root (--previous, one per existing root, each the root the chain holds) (QUOTA_RISES).
 *
 * HH5: the transaction carries lateTotal, recomputed here from the leaves and the migration's deposits at the checkpoint block (the sum of
 * max(0, amount - deposited - lateDeposited)); it must equal the checkpoint folder's manifest.json (CHECKPOINT_LATE_TOTAL), the calldata's
 * (CALLDATA_LATE_TOTAL), and not exceed the latest root's (LATE_TOTAL_RISES, which the contract also refuses).
 *
 * --json writes the flat Safe transaction (nothing is simulated: each signer runs --verify-tx). --verify-tx decodes a proposed one
 * (flat or a transaction-builder export), holds it byte for byte, runs it through the Safe's real execTransaction on a fork, reads the
 * root back, and, for rootIndex 0, asks the forked contract's own lateClaimLimit for sample accounts with this checkpoint's proofs.
 * It then prints the safeTxHash, which each signer compares with their wallet.
 *
 * The amounts themselves are the checkpoint tool's: a second person re-runs `npm run checkpoint` at the same block and compares the root
 * (the tool's output is byte-identical across runs), as runbook step 2 does for the snapshot.
 *
 * Exit codes: 0 every check passed; 1 bad input or RPC failure; 2 refused, with a named reason; 3 the simulation disagreed.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createPublicClient, decodeEventLog, getAddress, http, isAddress, parseAbi, parseAbiItem, type Address, type Hex, type PublicClient } from "viem";
import { addEligibilityRootData, saleProblem, checkAddRootCall, checkCheckpointAgainstChain, checkCheckpointCoversSnapshot, checkNoQuotaRises, ELIGIBILITY_ABI, EligibilityRefused, lateLimitOf, lateTotalOf, parseCheckpoint, type Checkpoint } from "./eligibility.js";
import { execThroughSafe, ForkFailed, startFork, stopFork } from "./fork-sim.js";
import { safeMessage, withRetry } from "./lib.js";
import { migrationProblem, migrationSummary } from "./migration-checks.js";
import { modulesLines, ModulesRefused, requireStatedModules } from "./safe-modules.js";
import { planFromFile } from "./plan-modules.js";
import { FeeRefused } from "./fee.js";
import { parseSnapshot } from "./open-check-lib.js";
import { SAFE_EXECUTION_FAILURE_TOPIC, SAFE_EXECUTION_SUCCESS_TOPIC } from "./own-launch.js";
import { parseSafeTxFile, readSafeTxHash, SAFE_ABI, TxFileRefused } from "./safe-tx.js";

const ALLOWED_CHAINS = new Set([5042, 31337]);
const MAX_HEAD_AGE_SECONDS = 60n;
const MAX_BLOCKS_BEHIND = 120n;
const PHASE_WITHDRAWN = 2;
const PHASE_CLAIMING = 3;
const CONCURRENCY = 16;
/** How many accounts the forked contract's own lateClaimLimit is asked about, of each kind (capped, zero, uncapped). */
const SAMPLES = 3;
const MIGRATION = parseAbi([
  "function phase() view returns (uint8)",
  "function oldToken() view returns (address)",
  "function merkleRoot() view returns (bytes32)",
  "function snapshotBlock() view returns (uint64)",
  "function burnAt() view returns (uint256)",
  "function deposited(address) view returns (uint256)",
  "function lateDeposited(address) view returns (uint256)",
  "event DepositsWithdrawn(address indexed to, uint256 amount)",
]);

const SALE_VIEWS = parseAbi(["function owner() view returns (address)", "function sourcePool() view returns (address)", "function phase() view returns (uint8)"]);

class SimFailed extends Error {}

async function depositsAt(client: PublicClient, migration: Address, accounts: readonly Address[], blockNumber: bigint): Promise<Map<Address, bigint>> {
  const out = new Map<Address, bigint>();
  for (let i = 0; i < accounts.length; i += CONCURRENCY) {
    const batch = accounts.slice(i, i + CONCURRENCY);
    const read = await Promise.all(
      batch.map(async (who) => {
        const [d, l] = await Promise.all([withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: "deposited", args: [who], blockNumber })), withRetry(() => client.readContract({ address: migration, abi: MIGRATION, functionName: "lateDeposited", args: [who], blockNumber }))]);
        return d + l;
      }),
    );
    batch.forEach((who, j) => out.set(who, read[j]));
  }
  return out;
}

async function main(): Promise<number> {
  process.argv.forEach((arg, i) => {
    const path = arg === "--json" ? process.argv[i + 1] : arg.startsWith("--json=") ? arg.slice("--json=".length) : undefined;
    if (path) rmSync(path, { force: true });
  });
  const { values } = parseArgs({ options: { migration: { type: "string" }, "migration-deploy-tx": { type: "string" }, safe: { type: "string" }, portal: { type: "string" }, checkpoint: { type: "string" }, snapshot: { type: "string" }, plan: { type: "string" }, "sale-tx": { type: "string" }, previous: { type: "string", multiple: true }, json: { type: "string" }, "verify-tx": { type: "string" }, block: { type: "string" } } });
  const url = process.env.ARC_RPC_URL;
  if (!url) throw new Error("ARC_RPC_URL is not set, so nothing was checked. Do not sign");
  if ((values.json !== undefined) === (values["verify-tx"] !== undefined)) throw new Error("exactly one of --json and --verify-tx is required");
  for (const name of ["migration", "safe", "portal"] as const) if (!values[name] || !isAddress(values[name]!, { strict: true })) throw new Error(`--${name} must be an address, with a valid checksum if it's mixed case`);
  if (!values["migration-deploy-tx"] || !/^0x[0-9a-fA-F]{64}$/.test(values["migration-deploy-tx"])) throw new Error("--migration-deploy-tx must be the migration's deployment transaction hash, recorded at runbook step 3");
  if (!values["sale-tx"] || !/^0x[0-9a-fA-F]{64}$/.test(values["sale-tx"])) throw new Error("--sale-tx must be the Safe's sale transaction hash (bundle-sell's batch, or sell-floor's sale when the migration was withdrawn first): HH6 builds every checkpoint at it");
  if (!values.checkpoint) throw new Error("--checkpoint must be the folder `npm run checkpoint` wrote in tools/migrate-snapshot");
  if (!values.snapshot) throw new Error("--snapshot must be the snapshot's proofs.json (the one open-check checked at step 3)");
  if (values.block !== undefined && !/^\d+$/.test(values.block)) throw new Error("--block must be digits only");
  const migration = getAddress(values.migration!);
  const safe = getAddress(values.safe!);
  const portal = getAddress(values.portal!);
  const { allowedModules } = planFromFile(values.plan, [["--safe", safe], ["--migration", migration], ["--portal", portal]]);
  const checkpoint: Checkpoint = parseCheckpoint(readFileSync(join(values.checkpoint, "proofs.json"), "utf8"));
  const previous: Checkpoint[] = (values.previous ?? []).map((f) => parseCheckpoint(readFileSync(join(f, "proofs.json"), "utf8")));
  const manifestPath = join(values.checkpoint, "manifest.json");
  if (!existsSync(manifestPath)) throw new EligibilityRefused("CHECKPOINT_FILE", `${manifestPath} doesn't exist: --checkpoint must be the whole folder the checkpoint command wrote`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { root?: string; lateTotal?: string };
  if (typeof manifest.lateTotal !== "string" || !/^(0|[1-9]\d*)$/.test(manifest.lateTotal)) throw new EligibilityRefused("CHECKPOINT_FILE", "manifest.json has no lateTotal: it was built before HH5. Rebuild it");
  if (typeof manifest.root !== "string" || BigInt(manifest.root) !== BigInt(checkpoint.root)) throw new EligibilityRefused("CHECKPOINT_FILE", "manifest.json's root isn't proofs.json's: they aren't one run");
  const snapshot = parseSnapshot(readFileSync(values.snapshot, "utf8"));

  const client = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const chainId = await withRetry(() => client.getChainId());
  if (!ALLOWED_CHAINS.has(chainId)) throw new Error(`chain id ${chainId} is not Arc mainnet 5042 (or a local 31337 for proofs)`);
  const head = await withRetry(() => client.getBlock());
  const headAge = BigInt(Math.floor(Date.now() / 1000)) - head.timestamp;
  if (chainId === 5042 && headAge > MAX_HEAD_AGE_SECONDS) throw new EligibilityRefused("CHECKPOINT_BLOCK", `STALE_HEAD: the endpoint's head is ${headAge} seconds old, so this isn't the current block`);
  const block = values.block === undefined ? head.number : BigInt(values.block);
  if (block > head.number) throw new Error(`block ${block} is beyond the head ${head.number}`);
  if (head.number - block > MAX_BLOCKS_BEHIND) throw new EligibilityRefused("CHECKPOINT_BLOCK", `STALE_READ: block ${block} is ${head.number - block} behind the head, and the limit is ${MAX_BLOCKS_BEHIND}`);

  // ---- the migration
  const problem = await migrationProblem({ client, chainId, block, migration, deployTx: values["migration-deploy-tx"]!.toLowerCase() as Hex, safe, portal });
  if (problem) throw new EligibilityRefused("CHECKPOINT_MIGRATION", problem);
  const m = <T>(functionName: string, args: readonly unknown[] = []) => withRetry(() => client.readContract({ address: migration, abi: [...MIGRATION, ...ELIGIBILITY_ABI], functionName: functionName as never, args: args as never, blockNumber: block }) as Promise<T>);
  const [phase, oldToken, merkleRoot, snapshotBlock, burnAt, count] = await Promise.all([m<number>("phase"), m<Address>("oldToken"), m<Hex>("merkleRoot"), m<bigint>("snapshotBlock"), m<bigint>("burnAt"), m<bigint>("eligibilityRootCount")]);
  if (phase !== PHASE_WITHDRAWN && phase !== PHASE_CLAIMING) throw new EligibilityRefused("CHECKPOINT_MIGRATION", `the migration is in phase ${phase}. The runbook uploads a checkpoint after the sale: Withdrawn (2), before depositNewToken, or Claiming (3) for a later one`);
  if (phase === PHASE_CLAIMING && head.timestamp >= burnAt) throw new EligibilityRefused("CHECKPOINT_MIGRATION", "the claim window has closed: the contract refuses a new root");
  checkCheckpointAgainstChain(checkpoint, { chainId, migration, oldToken, merkleRoot, snapshotBlock });
  if (checkpoint.rootIndex !== count) throw new EligibilityRefused("CHECKPOINT_INDEX", `the file was built for rootIndex ${checkpoint.rootIndex}, and the migration has ${count} root${count === 1n ? "" : "s"}, so this one would be index ${count}: its leaves hash the wrong index and no proof would verify. Rebuild it with --root-index ${count}`);
  if (checkpoint.checkpointBlock >= block) throw new EligibilityRefused("CHECKPOINT_BLOCK", `the checkpoint block ${checkpoint.checkpointBlock} isn't before the read block ${block}`);
  const cpBlock = await withRetry(() => client.getBlock({ blockNumber: checkpoint.checkpointBlock }));
  if (cpBlock.hash!.toLowerCase() !== checkpoint.checkpointBlockHash) throw new EligibilityRefused("CHECKPOINT_BLOCK", `block ${checkpoint.checkpointBlock}'s hash is ${cpBlock.hash}, and the file says ${checkpoint.checkpointBlockHash}: it was built on another chain or a fork`);
  // HH6: every checkpoint is built at the Safe's sale: the file's saleTx, first log index and block are the receipt's.
  if (checkpoint.saleTx !== (values["sale-tx"] as string).toLowerCase()) throw new EligibilityRefused("CHECKPOINT_BLOCK", `the file was built at sale ${checkpoint.saleTx}, and --sale-tx is ${values["sale-tx"]}`);
  const sale = await withRetry(() => client.getTransactionReceipt({ hash: values["sale-tx"] as Hex }));
  // Tools audit round 1, M-1: the same sale rule as the checkpoint tool, so the sell-floor fallback (withdrawn alone, earlier) passes too.
  const [saleOwner, saleSourcePool, phaseBefore] = await Promise.all([
    withRetry(() => client.readContract({ address: migration, abi: SALE_VIEWS, functionName: "owner", blockNumber: sale.blockNumber })),
    withRetry(() => client.readContract({ address: migration, abi: SALE_VIEWS, functionName: "sourcePool", blockNumber: sale.blockNumber })),
    withRetry(() => client.readContract({ address: migration, abi: SALE_VIEWS, functionName: "phase", blockNumber: sale.blockNumber - 1n })),
  ]);
  const saleFirst = Math.min(...sale.logs.map((l) => l.logIndex));
  const earlier = await withRetry(() => client.getLogs({ address: migration, event: parseAbiItem("event DepositsWithdrawn(address indexed to, uint256 amount)"), fromBlock: sale.blockNumber, toBlock: sale.blockNumber }));
  const withdrawnEarlierInBlock = earlier.some((l) => l.logIndex !== null && l.logIndex < saleFirst);
  const notSale = saleProblem({ status: sale.status, logs: sale.logs.map((l) => ({ address: getAddress(l.address), topics: l.topics as Hex[] })) }, { migration, owner: getAddress(saleOwner), sourcePool: getAddress(saleSourcePool), oldToken: getAddress(oldToken), phaseBeforeSaleBlock: Number(phaseBefore), withdrawnEarlierInBlock });
  if (notSale) throw new EligibilityRefused("CHECKPOINT_BLOCK", `--sale-tx ${values["sale-tx"]} isn't the Safe's sale: ${notSale}`);
  if (sale.blockNumber !== checkpoint.checkpointBlock) throw new EligibilityRefused("CHECKPOINT_BLOCK", `the checkpoint must be at the sale's block ${sale.blockNumber}, and the file is at ${checkpoint.checkpointBlock}`);
  const firstLog = Math.min(...sale.logs.map((l) => l.logIndex));
  if (firstLog !== checkpoint.saleFirstLogIndex) throw new EligibilityRefused("CHECKPOINT_BLOCK", `the sale's first log is index ${firstLog}, and the file's replay stopped at ${checkpoint.saleFirstLogIndex}`);
  if (checkpoint.windowStart > sale.blockNumber) throw new EligibilityRefused("CHECKPOINT_BLOCK", `the window starts at ${checkpoint.windowStart}, after the sale's block`);
  const saleLine = `the Safe's sale ${values["sale-tx"]} (block ${sale.blockNumber}, first log ${firstLog}); window from block ${checkpoint.windowStart}, lowest balance up to the sale (HH6)`;
  // Earlier roots: one --previous per existing root, each the root the chain holds.
  if (BigInt(previous.length) !== count) throw new EligibilityRefused("CHECKPOINT_INDEX", `the migration has ${count} root${count === 1n ? "" : "s"}, and ${previous.length} --previous folder${previous.length === 1 ? " was" : "s were"} given: give each earlier root's folder, index 0 first`);
  let latestLate: bigint | null = null;
  for (const [i, p] of previous.entries()) {
    const [r, b, l] = await m<readonly [Hex, bigint, bigint]>("eligibilityRoots", [BigInt(i)]);
    if (p.saleTx !== checkpoint.saleTx) throw new EligibilityRefused("CHECKPOINT_ROOT", `--previous number ${i} was built at sale ${p.saleTx}, and this checkpoint at ${checkpoint.saleTx}`);
    if (p.rootIndex !== BigInt(i) || BigInt(r) !== BigInt(p.root) || b !== p.checkpointBlock) throw new EligibilityRefused("CHECKPOINT_ROOT", `--previous number ${i} is root ${p.root} at index ${p.rootIndex}, and the chain's root ${i} is ${r}`);
    latestLate = l;
  }
  // Every snapshot address has a leaf; every leaf is at least that address's deposits at the checkpoint block.
  const snapshotHolders = snapshot.holders.map((h) => ({ address: h.address, balance: h.balance }));
  if (BigInt(snapshot.root) !== BigInt(merkleRoot)) throw new EligibilityRefused("CHECKPOINT_SNAPSHOT", `--snapshot's root ${snapshot.root} isn't the migration's ${merkleRoot}`);
  const covered = checkCheckpointCoversSnapshot(checkpoint, snapshotHolders);
  checkNoQuotaRises(checkpoint, snapshotHolders, previous);
  const deposits = await depositsAt(client, migration, checkpoint.accounts.map((a) => a.address), checkpoint.checkpointBlock);
  const below = checkpoint.accounts.filter((a) => a.amount < deposits.get(a.address)!);
  if (below.length > 0) throw new EligibilityRefused("CHECKPOINT_DEPOSITS", `${below.length} leaf amount${below.length === 1 ? " is" : "s are"} below the address's own deposits in the migration at block ${checkpoint.checkpointBlock} (first: ${below[0].address}, ${below[0].amount} < ${deposits.get(below[0].address)}). A checkpoint amount is KAIRO held plus KAIRO deposited, so it is never below the deposit (HH3)`);

  const threshold = await withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "getThreshold", blockNumber: block })).catch(() => 0n);
  if (threshold === 0n) throw new EligibilityRefused("CHECKPOINT_MIGRATION", `${safe} doesn't answer getThreshold, so it isn't a Safe`);
  const liveModules = await requireStatedModules(client, safe, allowedModules, block);
  for (const l of modulesLines(safe, liveModules)) console.log(l);
  const safeNonce = await withRetry(() => client.readContract({ address: safe, abi: SAFE_ABI, functionName: "nonce", blockNumber: block }));
  // HH5: L, recomputed from the leaves and the chain's deposits; the folder's manifest must say the same.
  const lateTotal = lateTotalOf(checkpoint, deposits);
  if (BigInt(manifest.lateTotal) !== lateTotal) throw new EligibilityRefused("CHECKPOINT_LATE_TOTAL", `manifest.json says lateTotal ${manifest.lateTotal}, and recomputed from the leaves and the migration's deposits at block ${checkpoint.checkpointBlock} it is ${lateTotal}`);
  if (latestLate !== null && lateTotal > latestLate) throw new EligibilityRefused("LATE_TOTAL_RISES", `this root's lateTotal ${lateTotal} is above the latest root's ${latestLate}; the contract refuses it (LateTotalRises)`);
  const data = addEligibilityRootData(checkpoint.root, checkpoint.checkpointBlock, lateTotal);
  const total = checkpoint.accounts.reduce((s, a) => s + a.amount, 0n);

  console.log(`ELIGIBILITY-ROOT, chain ${chainId}${chainId === 31337 ? " (LOCAL CHAIN, NOT FOR SIGNING)" : ""}, block ${block}${block === head.number ? " (head)" : ` (${head.number - block} blocks behind the head ${head.number})`}.`);
  for (const line of await migrationSummary({ client, chainId, block, migration })) console.log(line);
  console.log(`\nWHAT addEligibilityRoot ADDS FOR GOOD. Roots are append-only (at most 8), and a late claim is held to the minimum over every one, so a root can only lower limits.`);
  console.log(`  1. Root ${checkpoint.root}, index ${checkpoint.rootIndex}: rebuilt here from the file's ${checkpoint.accounts.length} leaves, and every proof verifies.`);
  console.log(`  2. Checkpoint block ${checkpoint.checkpointBlock}${saleLine ? `: ${saleLine}` : ""}. Its hash ${checkpoint.checkpointBlockHash} is the chain's.`);
  console.log(`  3. Every one of the snapshot's ${snapshotHolders.length} addresses has a leaf; ${covered.zero} are 0. ${covered.capped} are below their snapshot balance, ${covered.reduction} raw in all: those holders' late claims are capped at what they still held. Total ${total} raw.`);
  console.log(`  4. Every leaf is at least the address's deposits (deposited + lateDeposited) at that block, all ${checkpoint.accounts.length} read.`);
  console.log(`  5. lateTotal ${lateTotal} raw (HH5's L: the sum of max(0, leaf - deposits)), recomputed here and equal to the folder's manifest.${latestLate !== null ? ` The latest root's is ${latestLate}.` : ""} depositNewToken sizes the late reserve from the latest root's.`);
  console.log(`  6. No leaf is above its snapshot balance${previous.length > 0 ? ` or its amount in the ${previous.length} earlier root${previous.length === 1 ? "" : "s"}` : ""} (HH6: no quota rises).`);
  console.log(`  7. NOT VERIFIED HERE: the leaf amounts themselves. This checks the file is whole, covers the snapshot, never rises and states its own L; only a second person's re-run of the checkpoint tool at the same sale, with the same root, checks the amounts. Do that before anyone signs.`);
  console.log(`  8. The caller is the Safe ${safe}: a CALL to ${migration}, no value, no refund, safeTxGas 0, at Safe nonce ${safeNonce}.`);

  if (values.json !== undefined) {
    writeFileSync(values.json, `${JSON.stringify({ to: migration, value: "0", data, operation: 0, nonce: safeNonce.toString() }, null, 2)}\n`);
    console.log(`\n  to ${migration}, value 0, operation 0, nonce ${safeNonce}\n  data ${data}`);
    console.log(`\nWRITTEN to ${values.json}. NOT CHECKED YET as a transaction: each signer runs --verify-tx on the transaction that will really be signed.`);
    return 0;
  }

  const tx = parseSafeTxFile(readFileSync(values["verify-tx"]!, "utf8"), { chainId, safe });
  checkAddRootCall(tx, { migration, root: checkpoint.root, checkpointBlock: checkpoint.checkpointBlock, lateTotal, safeNonce });
  const fork = await startFork(url, block, chainId);
  const execution = await execThroughSafe(fork.rpc, fork.client, safe, tx);
  const { receipt } = execution;
  if (receipt.status !== "success") throw new SimFailed(`addEligibilityRoot reverted on the fork, in the Safe's real execTransaction (gas used ${receipt.gasUsed}). Do not sign`);
  const fromSafe = receipt.logs.filter((l) => getAddress(l.address) === safe);
  if (fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_FAILURE_TOPIC) || !fromSafe.some((l) => l.topics[0] === SAFE_EXECUTION_SUCCESS_TOPIC)) throw new SimFailed("the Safe didn't log ExecutionSuccess: the outer call succeeded, and addEligibilityRoot inside it didn't");
  const added = receipt.logs.filter((l) => getAddress(l.address) === migration).flatMap((l) => {
    try {
      return [decodeEventLog({ abi: ELIGIBILITY_ABI, eventName: "EligibilityRootAdded", topics: l.topics as [Hex, ...Hex[]], data: l.data, strict: true }).args];
    } catch {
      return [];
    }
  });
  if (added.length !== 1 || added[0].index !== checkpoint.rootIndex || BigInt(added[0].root) !== BigInt(checkpoint.root) || added[0].checkpointBlock !== checkpoint.checkpointBlock || added[0].lateTotal !== lateTotal) throw new SimFailed("the migration didn't emit exactly one EligibilityRootAdded with this index, root, block and lateTotal");
  const f = <T>(functionName: string, args: readonly unknown[] = []) => fork.client.readContract({ address: migration, abi: ELIGIBILITY_ABI, functionName: functionName as never, args: args as never }) as Promise<T>;
  const [newCount, stored, latest] = await Promise.all([f<bigint>("eligibilityRootCount"), f<readonly [Hex, bigint, bigint]>("eligibilityRoots", [checkpoint.rootIndex]), f<bigint>("latestLateTotal")]);
  if (newCount !== count + 1n || BigInt(stored[0]) !== BigInt(checkpoint.root) || stored[1] !== checkpoint.checkpointBlock || stored[2] !== lateTotal || latest !== lateTotal) throw new SimFailed("eligibilityRootCount, eligibilityRoots or latestLateTotal doesn't read back as this root");
  // For the first root, the contract's own limit for sample accounts: min(snapshot, checkpoint).
  let sampled = 0;
  if (checkpoint.rootIndex === 0n) {
    const snapBy = new Map(snapshot.holders.map((h) => [getAddress(h.address), h] as const));
    const kinds = [checkpoint.accounts.filter((a) => a.amount === 0n), checkpoint.accounts.filter((a) => a.amount > 0n && a.amount < snapBy.get(a.address)!.balance), checkpoint.accounts.filter((a) => a.amount >= snapBy.get(a.address)!.balance)];
    for (const a of kinds.flatMap((k) => k.slice(0, SAMPLES))) {
      const h = snapBy.get(a.address)!;
      const [limit] = await f<readonly [bigint, bigint, bigint]>("lateClaimLimit", [a.address, h.balance, h.proof, [{ amount: a.amount, proof: a.proof }]]);
      if (limit !== lateLimitOf(h.balance, [a.amount])) throw new SimFailed(`the forked contract's lateClaimLimit for ${a.address} is ${limit}, and min(snapshot ${h.balance}, checkpoint ${a.amount}) is ${lateLimitOf(h.balance, [a.amount])}`);
      sampled++;
    }
  }
  const safeTxHash = await readSafeTxHash(client, safe, tx, tx.nonce ?? safeNonce, block);
  console.log(`\nSIMULATED through the Safe's real execTransaction on a local fork at block ${block}, ${execution.signers.length} of its owners approving, gas ${receipt.gasUsed}:`);
  console.log(`  ok the Safe logged ExecutionSuccess, and the migration emitted one EligibilityRootAdded(${checkpoint.rootIndex}, ${checkpoint.root}, ${checkpoint.checkpointBlock}, ${lateTotal})`);
  console.log(`  ok eligibilityRootCount is ${newCount}, eligibilityRoots(${checkpoint.rootIndex}) reads back equal, and latestLateTotal is ${lateTotal}`);
  if (sampled > 0) console.log(`  ok the forked contract's own lateClaimLimit, for ${sampled} sample accounts (zero, capped and uncapped leaves), is min(snapshot, checkpoint) with this file's proofs`);
  console.log(`\nSAFE TRANSACTION. Nothing has been sent. IRREVERSIBLE: roots can't be removed or replaced.`);
  console.log(`  to ${tx.to}, value 0, operation 0, safeTxGas 0\n  data ${tx.data}`);
  console.log(`  safeTxHash ${safeTxHash} at nonce ${tx.nonce ?? safeNonce}. Compare this with what your wallet shows before you sign.`);
  console.log(`\nELIGIBILITY-ROOT OK${chainId === 31337 ? " (LOCAL CHAIN, NOT FOR SIGNING)" : ""}.`);
  return 0;
}

main()
  .then(
    (code) => code,
    (error) => {
      if (error instanceof EligibilityRefused || error instanceof TxFileRefused || error instanceof ModulesRefused || error instanceof FeeRefused) {
        console.error(`REFUSED: ${safeMessage(error)}`);
        return 2;
      }
      if (error instanceof SimFailed || error instanceof ForkFailed) {
        console.error(`SIMULATION: ${safeMessage(error)}`);
        return 3;
      }
      console.error(`ERROR: ${safeMessage(error)}`);
      return 1;
    },
  )
  .then(async (code) => {
    await stopFork();
    process.exitCode = code;
    setTimeout(() => process.exit(code), 3_000).unref();
  });
