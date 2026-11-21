/**
 * HH3 + HH6 (owner rulings 2026-11-20): builds one eligibility root (a balance checkpoint) for ArgusMigration.addEligibilityRoot, and
 * HH5's lateTotal L that goes on chain with it. Read-only.
 *
 *   ARC_RPC_URL=... npx tsx src/checkpoint.ts --snapshot <snapshot folder> --migration 0x... --sale-tx 0x<hash> --out <folder> \
 *       [--window-start N] [--root-index 0] [--previous <earlier checkpoint folder>]... [--chunk 10000] [--other-lp include|exclude] \
 *       [--ack-pool-unexplained-raw N] [--ack-pool-unexplained-raw-start N]
 *
 * HH6, Andrew's rule: every address in the folder's snapshot.csv gets a leaf (a zero one too; no address is added). Its amount is
 *   the lowest wallet KAIRO it held from the start of the window up to the Safe's sale transaction (exclusive), replayed from Transfer
 *   logs in order and stopping at the sale's first log
 *   + the lowest credited LP KAIRO among the window start and the state immediately before the sale (src/window.ts says exactly what
 *   is and isn't seen inside the sale's block)
 *   + what it deposited on time (deposited + lateDeposited, read from the migration at the sale's block),
 * capped at its snapshot amount and at its amount in every earlier root, so no quota ever rises. The window starts at the block of the
 * migration's DepositsWithdrawn unless --window-start states an earlier one (never before the block after the snapshot). The start
 * balances are the end of the block before the window. The checkpoint block (what addEligibilityRoot records) is the sale's block.
 *
 * lateTotal L = the sum over accounts of max(0, amount - deposited - lateDeposited): printed and in manifest.json. depositNewToken
 * sizes the late reserve from the latest root's L.
 *
 * The other-LP decision and the exclusions are the snapshot folder's (config.json, else rebuilt from proofs.json). --other-lp may be
 * given only when the folder recorded "none" and other LPs now hold some. --ack-pool-unexplained-raw is the pool's figure at the end
 * of the block before the sale's block, --ack-pool-unexplained-raw-start the figure at the end of the block before the window (the
 * same read when the window starts in the sale's block).
 *
 * Refused (exit 2) unless: the sale transaction succeeded, is in a block at or after the window start, and moved KAIRO from the
 * migration's owner to the migration's sourcePool; the migration is the snapshot's; the root index is the next one; one --previous
 * folder is given per existing root, each the root the chain holds at its index, built at the same sale transaction; the sale's
 * block's logs, replayed whole, give every touched snapshot account's balanceOf at the end of that block.
 *
 * Exit codes: 0 ok; 1 bad input or an unexpected error; 2 an RPC failure, a replay inconsistency, or the chain disagreeing with the
 * folder; 3 a self-check failed; 4 a decision is needed (--other-lp). The RPC URL comes only from the environment and is never printed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createPublicClient, getAddress, http, isAddress, isHex, parseAbi, parseAbiItem, toEventSelector, type Address, type Hex, type PublicClient } from "viem";
import { buildCheckpoint, FolderError, parsePreviousCheckpoint, parseSnapshotFolder } from "./checkpoint-lib.js";
import { computeCredits, ERC20, LOG_BATCH, mcRead, MULTICALL_BATCH, RPC_BATCH, TRANSFER, type Credited } from "./credit.js";
import { applyTransfers, checkedBatchFetch, checkedLogFetch, createBatcher, DecisionNeeded, fetchRangesBatched, MULTICALL3, multicall3Send, normaliseRaw, ReplayError, safeMessage, SelfCheckError, withRetry, type TransferLike } from "./lib.js";
import { lowestWalletBalances, lpByOwner, touchedBeforeSale, windowCredit, type ManagerLog, type SaleCut } from "./window.js";

const MIGRATION = parseAbi([
  "function oldToken() view returns (address)",
  "function owner() view returns (address)",
  "function sourcePool() view returns (address)",
  "function snapshotBlock() view returns (uint64)",
  "function merkleRoot() view returns (bytes32)",
  "function eligibilityRootCount() view returns (uint256)",
  "function eligibilityRoots(uint256) view returns (bytes32 root, uint64 checkpointBlock, uint256 lateTotal)",
  "function deposited(address) view returns (uint256)",
  "function lateDeposited(address) view returns (uint256)",
]);
const DEPOSITS_WITHDRAWN = parseAbiItem("event DepositsWithdrawn(address indexed to, uint256 amount)");
const TRANSFER_TOPIC = toEventSelector(TRANSFER);
const DECREASE_TOPIC = toEventSelector(parseAbiItem("event DecreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)"));
const COLLECT_TOPIC = toEventSelector(parseAbiItem("event Collect(uint256 indexed tokenId, address recipient, uint256 amount0, uint256 amount1)"));
const word = (h: Hex | undefined) => (h === undefined ? null : BigInt(h));
const addrTopic = (h: Hex | undefined) => (h === undefined ? null : getAddress(`0x${h.slice(26)}`));

function fail(code: number, message: string): never {
  console.error(`ERROR: ${message}`);
  process.exit(code);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      snapshot: { type: "string" },
      migration: { type: "string" },
      "sale-tx": { type: "string" },
      "window-start": { type: "string" },
      "root-index": { type: "string", default: "0" },
      previous: { type: "string", multiple: true },
      out: { type: "string" },
      chunk: { type: "string", default: "10000" },
      "other-lp": { type: "string" },
      "ack-pool-unexplained-raw": { type: "string" },
      "ack-pool-unexplained-raw-start": { type: "string" },
    },
  });
  const rpcUrl = process.env.ARC_RPC_URL;
  if (!rpcUrl) fail(1, "ARC_RPC_URL is not set");
  if (!values.snapshot || !values.migration || !values["sale-tx"] || !values.out) fail(1, "--snapshot, --migration, --sale-tx and --out are required (HH6: the checkpoint block is the sale's block, so there is no --block)");
  if (!isAddress(values.migration, { strict: true })) fail(1, "--migration must be an address");
  const migration = getAddress(values.migration);
  const saleTx = values["sale-tx"].toLowerCase() as Hex;
  if (!isHex(saleTx) || saleTx.length !== 66) fail(1, "--sale-tx must be a 32-byte transaction hash");
  if (values["window-start"] !== undefined && !/^\d+$/.test(values["window-start"])) fail(1, "--window-start must be a block number");
  if (!/^\d+$/.test(values["root-index"]!)) fail(1, "--root-index must be a whole number");
  const rootIndex = BigInt(values["root-index"]!);
  if (!/^\d+$/.test(values.chunk!) || BigInt(values.chunk!) <= 0n) fail(1, "--chunk must be positive");
  const chunk = BigInt(values.chunk!);
  const ack = (name: "ack-pool-unexplained-raw" | "ack-pool-unexplained-raw-start") => {
    const raw = values[name];
    if (raw === undefined) return undefined;
    const t = normaliseRaw(raw);
    if (t === null) fail(1, `--${name} must be digits only`);
    return BigInt(t);
  };
  const ackSale = ack("ack-pool-unexplained-raw");
  const ackStart = ack("ack-pool-unexplained-raw-start");
  const flagDecision = values["other-lp"];
  if (flagDecision !== undefined && flagDecision !== "include" && flagDecision !== "exclude") fail(1, "--other-lp must be include or exclude");

  const dir = values.snapshot;
  const file = (f: string) => join(dir, f);
  for (const f of ["snapshot.csv", "proofs.json"]) if (!existsSync(file(f))) fail(1, `${file(f)} doesn't exist: --snapshot must be the folder the snapshot command wrote`);
  let folder: ReturnType<typeof parseSnapshotFolder>;
  let previous: Array<ReturnType<typeof parsePreviousCheckpoint>>;
  try {
    folder = parseSnapshotFolder({ snapshotCsv: readFileSync(file("snapshot.csv"), "utf8"), proofsJson: readFileSync(file("proofs.json"), "utf8"), configJson: existsSync(file("config.json")) ? readFileSync(file("config.json"), "utf8") : null });
    previous = (values.previous ?? []).map((f) => {
      const pf = join(f, "proofs.json");
      if (!existsSync(pf)) throw new FolderError(`--previous ${f} has no proofs.json: it must be a folder this command wrote`);
      return parsePreviousCheckpoint(readFileSync(pf, "utf8"));
    });
  } catch (error) {
    if (error instanceof FolderError) fail(1, `${error.message}`);
    throw error;
  }
  const cfg = folder.config;
  if (cfg.otherLp !== "none" && flagDecision !== undefined && flagDecision !== cfg.otherLp) fail(1, `the snapshot recorded --other-lp ${cfg.otherLp}, and a checkpoint applies the snapshot's rules: --other-lp ${flagDecision} would change them`);
  const decision = cfg.otherLp === "none" ? (flagDecision as "include" | "exclude" | undefined) : cfg.otherLp;

  const client = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  const batchClient = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 120_000, batch: { batchSize: RPC_BATCH, wait: 0 }, fetchFn: checkedBatchFetch() }) }) as PublicClient;
  const latest = await withRetry("getBlockNumber", () => client.getBlockNumber());
  const chainId = await withRetry("getChainId", () => client.getChainId());
  if (chainId !== folder.chainId) throw new ReplayError(`CHAIN_MISMATCH: the endpoint is chain ${chainId}, and the snapshot folder is chain ${folder.chainId}`);

  // The migration at the head must be the one this snapshot opened, and the root's index must be the next one.
  const head = { blockNumber: latest };
  const readHead = <T>(functionName: "oldToken" | "snapshotBlock" | "merkleRoot" | "eligibilityRootCount" | "sourcePool", args?: readonly unknown[]) => withRetry(`${functionName} ${migration}`, () => client.readContract({ address: migration, abi: MIGRATION, functionName, args, ...head } as never) as Promise<T>);
  const migrationCode = await withRetry(`getCode ${migration}`, () => client.getCode({ address: migration, ...head }));
  if (!migrationCode || migrationCode === "0x") throw new ReplayError(`MIGRATION_MISMATCH: ${migration} has no code at the head (block ${latest})`);
  const [oldToken, onChainSnapshotBlock, merkleRoot, count, sourcePool] = await Promise.all([readHead<Address>("oldToken"), readHead<bigint>("snapshotBlock"), readHead<string>("merkleRoot"), readHead<bigint>("eligibilityRootCount"), readHead<Address>("sourcePool")]);
  const mismatches: string[] = [];
  if (getAddress(oldToken) !== folder.token) mismatches.push(`oldToken() is ${getAddress(oldToken)}, and the snapshot's token is ${folder.token}`);
  if (BigInt(onChainSnapshotBlock) !== folder.snapshotBlock) mismatches.push(`snapshotBlock() is ${onChainSnapshotBlock}, and the snapshot's block is ${folder.snapshotBlock}`);
  if (merkleRoot.toLowerCase() !== folder.snapshotRoot.toLowerCase()) mismatches.push(`merkleRoot() is ${merkleRoot}, and the snapshot's root is ${folder.snapshotRoot}`);
  if (mismatches.length > 0) throw new ReplayError(`MIGRATION_MISMATCH at the head (block ${latest}): ${mismatches.join("; ")}`);
  if (count !== rootIndex) throw new ReplayError(`ROOT_INDEX_MISMATCH: --root-index ${rootIndex}, and the migration has ${count} eligibility roots, so the next root gets index ${count}. Each leaf commits to its index, so a root built for another index can never verify`);

  // HH6: the sale transaction is where the replay stops.
  const receipt = await withRetry(`receipt ${saleTx}`, () => client.getTransactionReceipt({ hash: saleTx }), 8, 1_000);
  if (receipt.transactionHash.toLowerCase() !== saleTx) throw new ReplayError(`asked for receipt ${saleTx} and got ${receipt.transactionHash}`);
  if (receipt.status !== "success") throw new ReplayError(`SALE_TX: ${saleTx} reverted`);
  if (receipt.logs.length === 0) throw new ReplayError(`SALE_TX: ${saleTx} emitted no logs, so it sold nothing`);
  const saleBlock = receipt.blockNumber;
  const cut: SaleCut = { saleBlock, firstLogIndex: Math.min(...receipt.logs.map((l) => l.logIndex)) };
  if (saleBlock >= latest) console.warn(`WARNING: the sale's block ${saleBlock} is the head: addEligibilityRoot refuses a block that isn't already past (CheckpointNotPast) until another block is mined`);
  const owner = await withRetry(`owner ${migration} ${saleBlock}`, () => client.readContract({ address: migration, abi: MIGRATION, functionName: "owner", blockNumber: saleBlock }));
  const sold = receipt.logs.filter((l) => getAddress(l.address) === folder.token && l.topics[0] === TRANSFER_TOPIC && l.topics.length === 3 && addrTopic(l.topics[1]) === getAddress(owner) && addrTopic(l.topics[2]) === getAddress(sourcePool));
  if (sold.length === 0) throw new ReplayError(`SALE_TX: ${saleTx} moves no ${folder.token} from the migration's owner ${owner} to its sourcePool ${sourcePool}: it isn't the Safe's sale`);
  // withdrawDeposits runs once (it moves the phase to Withdrawn). With bundle-sell it is inside the sale's own transaction, so the receipt
  // says where the window starts; for the sell-floor fallback (withdrawn alone, earlier) the range is scanned in --chunk blocks, as the
  // replay is, because an endpoint may refuse a 14-day getLogs range.
  const withdrawTopic = toEventSelector(DEPOSITS_WITHDRAWN);
  const inSale = receipt.logs.filter((l) => getAddress(l.address) === migration && l.topics[0] === withdrawTopic);
  const withdrawals =
    inSale.length > 0
      ? inSale.map((l) => ({ blockNumber: saleBlock, transactionHash: l.transactionHash as Hex }))
      : await fetchRangesBatched(folder.snapshotBlock, saleBlock, chunk, LOG_BATCH, checkedLogFetch(
          (from, to) => batchClient.getLogs({ address: migration, event: DEPOSITS_WITHDRAWN, fromBlock: from, toBlock: to, strict: true }),
          (l) => ({ blockNumber: l.blockNumber, transactionHash: l.transactionHash as Hex }),
        ));
  if (withdrawals.length !== 1) throw new ReplayError(`WINDOW: the migration emitted ${withdrawals.length} DepositsWithdrawn ${inSale.length > 0 ? "in the sale's transaction" : "between the snapshot block and the sale's block"}; the window needs exactly one`);
  const withdrawBlock = withdrawals[0].blockNumber;
  const windowStart = values["window-start"] === undefined ? withdrawBlock : BigInt(values["window-start"]);
  if (windowStart > withdrawBlock) fail(1, `--window-start ${windowStart} is after withdrawDeposits' block ${withdrawBlock}: an operator may only state an earlier start`);
  if (windowStart <= folder.snapshotBlock) fail(1, `--window-start ${windowStart} must be after the snapshot block ${folder.snapshotBlock}: the start balances are the end of the block before the window`);
  console.log(`sale transaction:   ${saleTx}, block ${saleBlock}, first log index ${cut.firstLogIndex} (the replay stops there); it moves ${sold.length} KAIRO transfer(s) from the owner ${getAddress(owner)} to ${getAddress(sourcePool)}`);
  console.log(`window:             block ${windowStart}${values["window-start"] === undefined ? ` (withdrawDeposits' block, ${withdrawals[0].transactionHash})` : ` (stated by --window-start; withdrawDeposits was at ${withdrawBlock})`} to the sale; start balances at the end of block ${windowStart - 1n}`);

  // Earlier roots: one --previous per root, each the one the chain holds, built at this sale.
  if (BigInt(previous.length) !== count) fail(1, `the migration has ${count} eligibility roots, and ${previous.length} --previous folders were given: give each earlier root's folder, index 0 first`);
  for (const [i, p] of previous.entries()) {
    const [r] = (await withRetry(`eligibilityRoots ${i}`, () => client.readContract({ address: migration, abi: MIGRATION, functionName: "eligibilityRoots", args: [BigInt(i)], ...head }))) as readonly [Hex, bigint, bigint];
    if (p.rootIndex !== i || p.migration !== migration || p.root.toLowerCase() !== r.toLowerCase()) throw new ReplayError(`PREVIOUS_ROOT: --previous number ${i} is root ${p.root} at index ${p.rootIndex} of ${p.migration}, and the chain's root ${i} is ${r}`);
    if (p.saleTx !== null && p.saleTx !== saleTx) throw new ReplayError(`PREVIOUS_ROOT: root ${i} was built at sale ${p.saleTx}, not ${saleTx}`);
  }
  const atSale = await withRetry(`getCode ${migration} ${saleBlock}`, () => client.getCode({ address: migration, blockNumber: saleBlock }));
  if (!atSale || atSale === "0x") throw new ReplayError(`MIGRATION_NOT_DEPLOYED: ${migration} has no code at block ${saleBlock}`);
  console.log(`checkpoint ${rootIndex} of ${migration} at the sale's block ${saleBlock}; snapshot block ${folder.snapshotBlock}, root ${folder.snapshotRoot}, ${folder.accounts.length} accounts${folder.configFingerprint ? `, config ${folder.configFingerprint}` : ", config rebuilt from proofs.json (no config.json)"}`);

  const credits = (block: bigint, ackUnexplained: bigint | undefined) =>
    computeCredits({ client, batchClient, chainId, token: folder.token, block, latest, creationBlock: cfg.creationBlock, chunk, exclusions: cfg.exclusions, lpPool: cfg.lpPool, positionManager: cfg.positionManager, decision, ackUnexplained });
  // The end of the block before the sale's block: LP immediately before the sale, and every Transfer up to it.
  const pre: Credited = await credits(saleBlock - 1n, ackSale);
  // The end of the block before the window: the start balances and the LP at the window start (one read when they're the same block).
  const startRun: Credited = windowStart === saleBlock ? pre : await credits(windowStart - 1n, ackStart);
  const lpOf = (c: Credited, zeroed?: ReadonlySet<bigint>) => (c.recorded === "include" ? lpByOwner(c.scan.positions, zeroed) : new Map<Address, bigint>());
  const walletStart = new Map<Address, bigint>();
  applyTransfers(walletStart, startRun.logs);

  // The sale's block, whole: Transfers (for the replay up to the sale, and to prove the block's set complete) and the manager's logs.
  const blockLogs = await withRetry(`getLogs ${saleBlock}`, () => batchClient.getLogs({ fromBlock: saleBlock, toBlock: saleBlock }));
  for (const l of blockLogs) if (l.blockNumber !== saleBlock || l.removed) throw new ReplayError(`getLogs for block ${saleBlock} returned a log at ${l.blockNumber}${l.removed ? " (removed)" : ""}`);
  const saleBlockTransfers: TransferLike[] = blockLogs
    .filter((l) => getAddress(l.address) === folder.token && l.topics[0] === TRANSFER_TOPIC && l.topics.length === 3)
    .map((l) => ({ from: addrTopic(l.topics[1])!, to: addrTopic(l.topics[2])!, value: BigInt(l.data), blockNumber: saleBlock, logIndex: l.logIndex!, transactionHash: l.transactionHash! }));
  for (const l of receipt.logs) if (!blockLogs.some((b) => b.logIndex === l.logIndex && b.transactionHash?.toLowerCase() === saleTx)) throw new ReplayError(`getLogs for block ${saleBlock} is missing the sale's log ${l.logIndex}`);
  const asManagerLog = (l: { blockNumber: bigint | null; logIndex: number | null; topics: readonly Hex[] }): ManagerLog => {
    const t = l.topics[0];
    const kind = t === DECREASE_TOPIC ? "decrease" : t === COLLECT_TOPIC ? "collect" : t === TRANSFER_TOPIC && l.topics.length === 4 ? "transfer" : "other";
    return { blockNumber: l.blockNumber!, logIndex: l.logIndex!, kind, tokenId: kind === "transfer" ? word(l.topics[3]) : kind === "other" ? null : word(l.topics[1]) };
  };
  // Tools audit round 1, L-1: every manager log in the window, not only the sale's block (earlier blocks in --chunk ranges).
  const earlierManagerLogs =
    cfg.lpPool === "none" || windowStart >= saleBlock
      ? []
      : await fetchRangesBatched(windowStart, saleBlock - 1n, chunk, LOG_BATCH, checkedLogFetch((from, to) => batchClient.getLogs({ address: cfg.positionManager, fromBlock: from, toBlock: to }), (l) => asManagerLog(l as never)));
  const managerLogs: ManagerLog[] = cfg.lpPool === "none" ? [] : [...earlierManagerLogs, ...blockLogs.filter((l) => getAddress(l.address) === cfg.positionManager).map((l) => asManagerLog(l as never))];
  const touched = touchedBeforeSale(managerLogs, cut, windowStart);
  // Proof the sale block's Transfer set is whole: replayed in full on top of the end of the block before, every snapshot account it
  // touches must equal balanceOf at the end of the sale's block.
  {
    const full = new Map<Address, bigint>();
    applyTransfers(full, pre.logs);
    applyTransfers(full, saleBlockTransfers);
    const inSnap = new Set(folder.accounts.map(([a]) => a));
    // Tools audit round 1, L-2: every snapshot account, not only those the returned logs mention, so a transaction whose logs the endpoint
    // dropped whole can't leave its sender's low too high. Through Multicall3 at the end of the sale's block.
    void inSnap;
    const hit = folder.accounts.map(([a]) => a);
    const saleMc = createBatcher(multicall3Send(async (data) => (await client.call({ to: MULTICALL3, data, blockNumber: saleBlock })).data), MULTICALL_BATCH);
    const onChain = await Promise.all(hit.map((a) => withRetry(`balanceOf ${a} ${saleBlock}`, mcRead<bigint>(saleMc, folder.token, ERC20, "balanceOf", [a]))));
    hit.forEach((a, i) => {
      if ((full.get(a) ?? 0n) !== onChain[i]) throw new SelfCheckError(`RECONCILE FAILED: ${a} replays to ${full.get(a) ?? 0n} at the end of the sale's block ${saleBlock}, and balanceOf is ${onChain[i]}: the block's logs are incomplete`);
    });
    console.log(`sale block:         ${saleBlockTransfers.length} KAIRO transfers, ${saleBlockTransfers.filter((t) => t.logIndex < cut.firstLogIndex).length} before the sale; every one of the ${hit.length} snapshot accounts equal to balanceOf at the end of the block; ${touched.size} LP positions touched before the sale (credited 0 there)`);
  }

  const accounts = folder.accounts.map(([a]) => a);
  const windowLogs = [...pre.logs.filter((l) => l.blockNumber >= windowStart), ...saleBlockTransfers];
  const wallet = lowestWalletBalances({ accounts, start: walletStart, logs: windowLogs, windowStart, cut });
  const w = windowCredit({ accounts, wallet, lpStart: lpOf(startRun), lpBeforeSale: lpOf(pre, touched) });

  // deposited + lateDeposited for every account, read at the end of the block before the sale's (pre's batcher). They equal the sale
  // block's: a deposit needs now < depositEnd and withdrawDeposits now >= depositEnd, and lateDeposited is 0 before Claiming.
  const reads = await Promise.all(accounts.flatMap((a) => [withRetry(`deposited ${a}`, mcRead<bigint>(pre.mc, migration, MIGRATION, "deposited", [a])), withRetry(`lateDeposited ${a}`, mcRead<bigint>(pre.mc, migration, MIGRATION, "lateDeposited", [a]))]));
  const deposits = new Map(accounts.map((a, i) => [a, { deposited: reads[2 * i], lateDeposited: reads[2 * i + 1] }] as const));
  const depositedTotal = reads.reduce((s, v) => s + v, 0n);

  const block = await withRetry(`getBlock ${saleBlock}`, () => client.getBlock({ blockNumber: saleBlock }));
  if (!block?.hash || block.number !== saleBlock) throw new ReplayError(`BLOCK_HASH: the hash of block ${saleBlock} can't be read`);
  const cp = buildCheckpoint({
    chainId,
    token: folder.token,
    migration,
    rootIndex,
    checkpointBlock: saleBlock,
    checkpointBlockHash: block.hash,
    snapshotRoot: folder.snapshotRoot,
    snapshotBlock: folder.snapshotBlock,
    configFingerprint: folder.configFingerprint,
    accounts,
    credited: w.credited,
    deposits,
    snapshotAmounts: new Map(folder.accounts),
    previous: previous.map((p) => p.amounts),
    window: { windowStart, saleTx, saleFirstLogIndex: cut.firstLogIndex },
  });
  mkdirSync(values.out, { recursive: true });
  for (const [name, text] of Object.entries(cp.files)) writeFileSync(join(values.out, name), text);

  console.log(`root:               ${cp.root}`);
  console.log(`root index:         ${rootIndex}`);
  console.log(`accounts:           ${cp.amounts.length} (every snapshot.csv address), ${cp.zeroCount} at 0; ${cp.cappedBySnapshot} capped at the snapshot amount, ${cp.cappedByPrevious} at an earlier root`);
  console.log(`total:              ${cp.totalAmount} (of which deposited + lateDeposited ${depositedTotal})`);
  console.log(`lateTotal (L):      ${cp.lateTotal}`);
  console.log(`other LP decision:  ${pre.recorded}`);
  console.log(`written:            ${["checkpoint.csv", "root.txt", "proofs.json", "manifest.json"].map((f) => join(values.out!, f)).join(", ")}`);
  console.log(`upload (the Safe):  addEligibilityRoot(${cp.root}, ${saleBlock}, ${cp.lateTotal})`);
}

main().catch((error) => {
  if (error instanceof ReplayError) fail(2, error.message);
  if (error instanceof SelfCheckError) fail(3, error.message);
  if (error instanceof DecisionNeeded) fail(4, error.message);
  fail(1, safeMessage(error));
});
