/**
 * Argus Migrate snapshot tool (PRD section 3). Read-only.
 *
 *   ARC_RPC_URL=... npx tsx src/snapshot.ts --token 0x... --block N \
 *       [--exclusions file] [--creation-block N] [--chunk 10000] [--out output] \
 *       [--lp-pool 0x...|none] [--position-manager 0x...] [--other-lp include|exclude] [--ack-pool-unexplained-raw N]
 *
 * Round 8 T15:
 *  - The supply check can't see a dropped or repeated transfer between two holders, because the total doesn't move. So no log may
 *    come back twice (by transaction and log index), none may sit outside the range asked for, and every address any log touched
 *    is compared with the token's own balanceOf at the snapshot block. Any difference stops the run.
 *  - KAIRO in other LPs' positions in the excluded pool (about 17.3M at block 29,194,401) belongs to those LPs, not the pool. The
 *    tool finds every position the shared position manager holds in the pool, values each at the snapshot block with the manager's
 *    own decreaseLiquidity and collect, read-only from its owner, and proves the list is whole against the pool's balance. If any
 *    owner that isn't excluded holds some, a person decides: --other-lp include credits each owner's KAIRO to their leaf, and
 *    --other-lp exclude leaves it out with the pool. Without a decision there is no root.
 *
 * R9-25: reads are batched. Every eth_call that doesn't depend on its sender (totalSupply aside: balanceOf, the pool's reads,
 * ownerOf, positions, protocolFees) goes through Multicall3's aggregate3 (lib.ts MULTICALL3, pinned by address and code hash and
 * checked at the head and at the snapshot block), at the snapshot block, at most MULTICALL_BATCH calls per eth_call and one in flight
 * at a time; each call's failure is its own, and none is ever read as zero. getCode, getLogs, the receipts and the position
 * valuations (an eth_call from the owner, which Multicall3 can't make) use JSON-RPC batching: up to RPC_BATCH (LOG_BATCH for getLogs)
 * calls in one HTTP request, one request in flight at a time, every call still retried on its own by withRetry, rate limits waited
 * out as before.
 *
 * Exit codes (R9-18: every one this file can return, README.md lists the same): 0 ok; 1 bad input (a missing or malformed flag,
 * ARC_RPC_URL unset, a block past the head, an unreadable exclusions file) or any other unexpected error, such as an output file
 * that can't be written; 2 an RPC failure (every read goes through withRetry, which retries and then throws a ReplayError) or a
 * replay inconsistency: negative balance, a repeated or stray log, malformed exclusions, an empty tree, a position that can't be
 * named, a direct position, Multicall3 missing or not the pinned code; 3 a self-check against the chain failed (supply, a balance,
 * the pool's account, credits past the pool); 4 a decision is needed (--other-lp). The RPC URL comes only from the environment and
 * is never printed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { createPublicClient, decodeFunctionResult, encodeFunctionData, encodePacked, formatUnits, getAddress, http, isAddress, keccak256, parseAbi, parseAbiItem, toEventSelector, type Abi, type Address, type Hex, type PublicClient } from "viem";
import {
  accountPool,
  applyLpCredits,
  applyTransfers,
  ARC_V3_POSITION_MANAGER,
  checkedLogFetch,
  checkMulticall3,
  createBatcher,
  DecisionNeeded,
  DEFAULT_EXCLUSIONS,
  eip7702Delegate,
  fetchRangesBatched,
  fetchTransferLogs,
  KAIRO_V3_POOL,
  listedOtherPositions,
  lpCredits,
  MULTICALL3,
  multicall3Send,
  NPM_ABI as NPM,
  ownerOrBurned,
  positionValueCalldata,
  partition,
  readExclusions,
  reconcileWithChain,
  ReplayError,
  checkedBatchFetch,
  safeMessage,
  SelfCheckError,
  tokenIdsForMints,
  touchedAddresses,
  withRetry,
  ZERO,
  type LpPosition,
  type PoolAccount,
  type TransferLike,
  type Unvaluable,
  unvaluableField,
  valuePosition,
} from "./lib.js";

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const MINT = parseAbiItem("event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)");
const INCREASE_LIQUIDITY = parseAbiItem("event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)");
const ERC20 = parseAbi(["function totalSupply() view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"]);
const POOL = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function protocolFees() view returns (uint128 token0, uint128 token1)",
  "function positions(bytes32 key) view returns (uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
]);
/** R9-25: calls per aggregate3 eth_call. */
const MULTICALL_BATCH = 200;
/** R9-25: calls per JSON-RPC batch (getCode, receipts, valuations), and getLogs ranges per batch. */
const RPC_BATCH = 50;
const LOG_BATCH = 10;

/** One aggregate3 batcher per run, at the snapshot block; `mcRead` decodes one call's answer, its failures its own. */
type Batcher = ReturnType<typeof createBatcher>;
const mcRead = <T>(mc: Batcher, address: Address, abi: Abi, functionName: string, args: readonly unknown[] = []) => async (): Promise<T> =>
  decodeFunctionResult({ abi, functionName, data: await mc.call({ target: address, callData: encodeFunctionData({ abi, functionName, args } as never) }) } as never) as T;

function fail(code: number, message: string): never {
  console.error(`ERROR: ${message}`);
  process.exit(code);
}

/** Lowest block at which the token has code. Needs an archive-capable endpoint, like the replay itself. */
async function findCreationBlock(client: PublicClient, token: Address, latest: bigint): Promise<bigint> {
  const hasCode = async (block: bigint) =>
    ((await withRetry(`getCode ${block}`, () => client.getCode({ address: token, blockNumber: block }))) ?? "0x") !== "0x";
  if (!(await hasCode(latest))) throw new ReplayError(`token ${token} has no code at block ${latest}`);
  let low = 0n;
  let high = latest;
  while (low < high) {
    const mid = (low + high) / 2n;
    if (await hasCode(mid)) high = mid;
    else low = mid + 1n;
  }
  return low;
}

/** `size` at once: with the JSON-RPC batching client, one HTTP request of `size` calls, one in flight at a time. */
async function inBatches<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

/**
 * Holders with code. PRD section 3 excludes every pool holding the token; only a human can tell a pool from a Safe. R9-22: an
 * EIP-7702 delegated EOA (code 0xef0100 || delegate) is a key-held wallet, so it is reported apart from the contracts.
 */
async function holdersWithCode(client: PublicClient, holders: Address[], block: bigint): Promise<{ withCode: Address[]; delegated: Array<[Address, Address]> }> {
  const codes = await inBatches(holders, RPC_BATCH, (address) => withRetry(`getCode ${address}`, () => client.getCode({ address, blockNumber: block })));
  const withCode = holders.filter((_, i) => (codes[i] ?? "0x") !== "0x");
  const delegated: Array<[Address, Address]> = [];
  holders.forEach((a, i) => {
    const d = eip7702Delegate(codes[i]);
    if (d !== null) delegated.push([a, d]);
  });
  return { withCode, delegated };
}

interface LpScan {
  pool: Address;
  positionManager: Address;
  skipped: string | null;
  positions: LpPosition[];
  account: PoolAccount | null;
  /** R9-23: positions whose valuation reverted, credited 0. */
  unvaluable: Unvaluable[];
}

/**
 * Round 8 T15. Every position the manager holds in the pool at the snapshot block, valued as its owner would get it back. A Mint
 * on the pool by anyone but the manager is a position this tool can't value: if one is still live, it stops. Then the pool's own
 * balance proves the list is whole (lib.ts accountPool).
 */
async function scanPool(a: { client: PublicClient; batchClient: PublicClient; mc: Batcher; token: Address; pool: Address; positionManager: Address; from: bigint; snapshotBlock: bigint; chunk: bigint; exclusions: ReadonlySet<Address>; poolBalance: bigint; ackUnexplained?: bigint }): Promise<LpScan> {
  const { client, batchClient, mc, token, pool, positionManager: npm, snapshotBlock } = a;
  const at = { blockNumber: snapshotBlock };
  const code = (await withRetry(`getCode ${pool}`, () => client.getCode({ address: pool, ...at }))) ?? "0x";
  if (code === "0x") return { pool, positionManager: npm, skipped: `${pool} has no code at block ${snapshotBlock}, so it isn't a pool here`, positions: [], account: null, unvaluable: [] };
  // R9-25: through Multicall3 at the snapshot block. A call that fails is retried on its own and, if it persists, stops the run.
  const read = <T>(address: Address, abi: typeof POOL | typeof NPM, functionName: string, args: readonly unknown[] = []) =>
    withRetry(`${functionName} ${address}`, mcRead<T>(mc, address, abi, functionName, args));
  const [token0, token1, fee] = await Promise.all([read<Address>(pool, POOL, "token0"), read<Address>(pool, POOL, "token1"), read<number>(pool, POOL, "fee")]);
  const side = getAddress(token0) === token ? 0 : getAddress(token1) === token ? 1 : -1;
  if (side < 0) throw new ReplayError(`--lp-pool ${pool} trades ${token0} and ${token1}, not ${token}. Name this token's pool, or --lp-pool none`);
  if (!a.exclusions.has(pool)) throw new ReplayError(`--lp-pool ${pool} isn't excluded, so its KAIRO would be counted twice. List it in --exclusions`);

  const mints = await fetchRangesBatched(a.from, snapshotBlock, a.chunk, LOG_BATCH, checkedLogFetch(
    (from, to) => batchClient.getLogs({ address: pool, event: MINT, fromBlock: from, toBlock: to, strict: true }),
    (l) => ({ owner: getAddress(l.args.owner), sender: getAddress(l.args.sender), tickLower: l.args.tickLower, tickUpper: l.args.tickUpper, transactionHash: l.transactionHash, logIndex: l.logIndex }),
  ));
  // Positions minted on the pool by anyone but the manager. Their key is (owner, ticks), so the pool says if one is still live.
  const direct = [...new Map(mints.filter((m) => m.owner !== npm).map((m) => [`${m.owner}:${m.tickLower}:${m.tickUpper}`, m])).values()];
  const directPositions = await Promise.all(direct.map((m) => read<readonly [bigint, bigint, bigint, bigint, bigint]>(pool, POOL, "positions", [keccak256Packed(m.owner, m.tickLower, m.tickUpper)])));
  direct.forEach((m, i) => {
    const [liquidity, , , owed0, owed1] = directPositions[i];
    if (liquidity !== 0n || owed0 !== 0n || owed1 !== 0n) throw new ReplayError(`DIRECT_POSITION: ${m.owner} holds a live position in ${pool} at ticks ${m.tickLower}..${m.tickUpper}, minted on the pool itself, not through ${npm}. This tool can only value the manager's positions, so it can't say how much of the pool is theirs`);
  });
  const managed = mints.filter((m) => m.owner === npm);
  const receipts = new Map<string, Array<{ address: Address; logIndex: number; tokenId: bigint | null }>>();
  const hashes = [...new Set(managed.map((m) => m.transactionHash.toLowerCase()))] as Hex[];
  await inBatches(hashes, RPC_BATCH, async (hash) => {
    // M1.8 Step 7: under this many reads at once the endpoint twice answered "receipt not found" four times running for a mined Mint
    // (0xb29ef23c... and 0x48af604f..., both returned at once when asked again). A receipt gets 8 attempts over about 2 minutes; past
    // that the run still stops, it never goes on without the receipt.
    const r = await withRetry(`receipt ${hash}`, () => batchClient.getTransactionReceipt({ hash }), 8, 1_000);
    // M1.10 audit: the receipt must be the one asked for, whatever the batch did.
    if (r.transactionHash.toLowerCase() !== hash.toLowerCase()) throw new ReplayError(`asked for receipt ${hash} and got ${r.transactionHash}`);
    receipts.set(
      hash,
      r.logs
        .filter((l) => getAddress(l.address) === npm && l.topics[0] === INCREASE_LIQUIDITY_TOPIC)
        .map((l) => ({ address: getAddress(l.address), logIndex: l.logIndex, tokenId: l.topics[1] ? BigInt(l.topics[1]) : null })),
    );
  });
  const tokenIds = tokenIdsForMints(managed, receipts);

  // Burned by the snapshot block only if ownerOf and positions both revert; an endpoint failure is retried, then stops the run.
  // R9-25: every ownerOf, then every positions, through Multicall3, all at once (the batcher sends them MULTICALL_BATCH at a time).
  const owners = await Promise.all(tokenIds.map((tokenId) => ownerOrBurned(tokenId, mcRead<Address>(mc, npm, NPM, "ownerOf", [tokenId]), mcRead(mc, npm, NPM, "positions", [tokenId]))));
  const live = tokenIds.map((tokenId, i) => ({ tokenId, owner: owners[i] })).filter((x): x is { tokenId: bigint; owner: Address } => x.owner !== null);
  type Npos = readonly [bigint, Address, Address, Address, number, number, number, bigint, bigint, bigint, bigint, bigint];
  const reads = await Promise.all(live.map(({ tokenId }) => read<Npos>(npm, NPM, "positions", [tokenId])));
  const unvaluable: Unvaluable[] = [];
  const valued = await inBatches(live.map((x, i) => ({ ...x, p: reads[i] })), RPC_BATCH, async ({ tokenId, owner, p }): Promise<LpPosition> => {
    const [, , p0, p1, pFee, , , liquidity, , , owed0, owed1] = p;
    if (getAddress(p0) !== getAddress(token0) || getAddress(p1) !== getAddress(token1) || pFee !== fee) throw new ReplayError(`position ${tokenId} is in ${p0}/${p1} fee ${pFee}, not this pool, though its Mint was on ${pool}`);
    if (liquidity === 0n && owed0 === 0n && owed1 === 0n) return { tokenId, owner, amount: 0n, ownerExcluded: a.exclusions.has(owner) };
    // The manager's own exit, read-only from its owner (the manager checks the caller): principal at the snapshot block's price,
    // plus every fee it has earned. R9-23: collect pays the zero address (the manager itself), and a revert is not fatal.
    const v = await valuePosition(tokenId, owner, side === 0 ? 0 : 1, async () => (await batchClient.call({ account: owner, to: npm, data: positionValueCalldata(tokenId, liquidity), ...at })).data);
    if (v.unvaluable) unvaluable.push(v.unvaluable);
    return { tokenId, owner, amount: v.amount, ownerExcluded: a.exclusions.has(owner) };
  });
  const positions = valued;
  unvaluable.sort((x, y) => (x.tokenId < y.tokenId ? -1 : x.tokenId > y.tokenId ? 1 : 0));
  // Printed before the pool's account, which counts their tokens as unexplained and may stop the run.
  for (const u of unvaluable) console.warn(`WARNING: position ${u.tokenId} of ${u.owner} can't be valued by the manager's own collect at block ${snapshotBlock} (${u.reason}). Credited 0, listed in proofs.json "unvaluable"; its tokens count as unexplained in the pool's account`);
  const [fees0, fees1] = await read<readonly [bigint, bigint]>(pool, POOL, "protocolFees");
  const account = accountPool({ poolBalance: a.poolBalance, positions, protocolFees: side === 0 ? fees0 : fees1, ackUnexplained: a.ackUnexplained });
  return { pool, positionManager: npm, skipped: null, positions, account, unvaluable };
}

const INCREASE_LIQUIDITY_TOPIC = toEventSelector(INCREASE_LIQUIDITY);
/** The pool's key for a position: keccak256(abi.encodePacked(owner, tickLower, tickUpper)). */
function keccak256Packed(owner: Address, tickLower: number, tickUpper: number): Hex {
  return keccak256(encodePacked(["address", "int24", "int24"], [owner, tickLower, tickUpper]));
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      token: { type: "string" },
      block: { type: "string" },
      exclusions: { type: "string" },
      "creation-block": { type: "string" },
      chunk: { type: "string", default: "10000" },
      out: { type: "string", default: "output" },
      "lp-pool": { type: "string" },
      "position-manager": { type: "string" },
      "other-lp": { type: "string" },
      "ack-pool-unexplained-raw": { type: "string" },
    },
  });

  const rpcUrl = process.env.ARC_RPC_URL;
  if (!rpcUrl) fail(1, "ARC_RPC_URL is not set");
  if (!values.token || !values.block) fail(1, "--token and --block are required");
  const token = getAddress(values.token);
  const snapshotBlock = BigInt(values.block);
  const chunk = BigInt(values.chunk!);
  if (chunk <= 0n) fail(1, "--chunk must be positive");
  const decision = values["other-lp"];
  if (decision !== undefined && decision !== "include" && decision !== "exclude") fail(1, "--other-lp must be include or exclude");
  const lpPoolText = values["lp-pool"] ?? KAIRO_V3_POOL;
  if (lpPoolText !== "none" && !isAddress(lpPoolText, { strict: true })) fail(1, "--lp-pool must be an address, or none");
  const npmText = values["position-manager"] ?? ARC_V3_POSITION_MANAGER;
  if (!isAddress(npmText, { strict: true })) fail(1, "--position-manager must be an address");
  const ackText = values["ack-pool-unexplained-raw"];
  if (ackText !== undefined && !/^\d+$/.test(ackText)) fail(1, "--ack-pool-unexplained-raw must be digits only");

  const exclusions = new Map<Address, string>(DEFAULT_EXCLUSIONS as ReadonlyArray<[Address, string]>);
  if (values.exclusions) for (const [address, label] of readExclusions(values.exclusions)) exclusions.set(address, label);

  const client = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
  // R9-25: the same endpoint, with calls made together sent as one JSON-RPC batch (inBatches and fetchRangesBatched bound how many).
  const batchClient = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 120_000, batch: { batchSize: RPC_BATCH, wait: 0 }, fetchFn: checkedBatchFetch() }) }) as PublicClient;
  const latest = await withRetry("getBlockNumber", () => client.getBlockNumber());
  if (snapshotBlock > latest) fail(1, `snapshot block ${snapshotBlock} is beyond the chain head ${latest}`);

  const creationBlock =
    values["creation-block"] !== undefined ? BigInt(values["creation-block"]) : await findCreationBlock(client, token, snapshotBlock);
  if (creationBlock > snapshotBlock) fail(1, `creation block ${creationBlock} is after the snapshot block ${snapshotBlock}`);
  const chainId = await withRetry("getChainId", () => client.getChainId());
  // R9-25: Multicall3 must be the pinned code at the head and at the snapshot block, or nothing is read through it.
  for (const at of [latest, snapshotBlock]) checkMulticall3(await withRetry(`getCode ${MULTICALL3} ${at}`, () => client.getCode({ address: MULTICALL3, blockNumber: at })), at);
  const mc = createBatcher(multicall3Send(async (data) => (await client.call({ to: MULTICALL3, data, blockNumber: snapshotBlock })).data), MULTICALL_BATCH);
  console.log(`chain ${chainId}, token ${token}, replaying blocks ${creationBlock}..${snapshotBlock} (chunk ${chunk}); reads batched through Multicall3 ${MULTICALL3} and JSON-RPC batches`);

  let chunks = 0;
  const logs = await fetchTransferLogs(
    (from, to) => batchClient.getLogs({ address: token, event: TRANSFER, fromBlock: from, toBlock: to, strict: true }),
    (l) => ({ from: l.args.from, to: l.args.to, value: l.args.value, blockNumber: l.blockNumber, logIndex: l.logIndex, transactionHash: l.transactionHash }),
    creationBlock,
    snapshotBlock,
    chunk,
    LOG_BATCH,
    undefined,
    () => {
      chunks++;
    },
  );

  const balances = new Map<Address, bigint>();
  applyTransfers(balances, logs);

  // The one check that catches a gap in the mints or burns, a rebasing token, or a token that moves balances silently.
  const totalSupply = await withRetry("totalSupply", () =>
    client.readContract({ address: token, abi: ERC20, functionName: "totalSupply", blockNumber: snapshotBlock }),
  );
  const replayedTotal = [...balances.values()].reduce((s, v) => s + v, 0n);
  if (replayedTotal !== totalSupply) {
    throw new SelfCheckError(`SELF-CHECK FAILED: the replayed balances sum to ${replayedTotal}, and totalSupply is ${totalSupply} (difference ${totalSupply - replayedTotal})`);
  }
  console.log(`supply self-check:  PASS (the replayed balances sum to totalSupply at block ${snapshotBlock})`);

  // Round 8 T15: a dropped or repeated transfer between two holders leaves the total alone. Every address against balanceOf.
  const touched = touchedAddresses(logs);
  const onChain = new Map<Address, bigint>();
  // R9-25: through Multicall3, MULTICALL_BATCH per eth_call. A balanceOf that fails is retried on its own, then stops the run: never 0.
  const read = await Promise.all(touched.map((address) => withRetry(`balanceOf ${address}`, mcRead<bigint>(mc, token, ERC20, "balanceOf", [address]))));
  touched.forEach((address, i) => onChain.set(address, read[i]));
  const mismatches = reconcileWithChain(balances, onChain, touched);
  if (mismatches.length > 0) {
    for (const m of mismatches.slice(0, 10)) console.error(`  ${m.address}: replayed ${m.replayed}, balanceOf ${m.onChain}`);
    throw new SelfCheckError(`RECONCILE FAILED: ${mismatches.length} of ${touched.length} addresses differ from balanceOf at block ${snapshotBlock}. Logs are missing or repeated, though the supply total agrees. Re-run, with a smaller --chunk or another endpoint`);
  }
  console.log(`reconciled:         PASS (${touched.length} addresses, every one equal to balanceOf at block ${snapshotBlock})`);

  // Round 8 T15: KAIRO in other LPs' positions in the excluded pool.
  const scan: LpScan =
    lpPoolText === "none"
      ? { pool: ZERO, positionManager: getAddress(npmText), skipped: "--lp-pool none", positions: [], account: null, unvaluable: [] }
      : await scanPool({ client, batchClient, mc, token, pool: getAddress(lpPoolText), positionManager: getAddress(npmText), from: creationBlock, snapshotBlock, chunk, exclusions: new Set(exclusions.keys()), poolBalance: balances.get(getAddress(lpPoolText)) ?? 0n, ackUnexplained: ackText === undefined ? undefined : BigInt(ackText) });
  const others = scan.positions.filter((p) => !p.ownerExcluded && p.amount > 0n);
  const outside = others.reduce((s, p) => s + p.amount, 0n);
  const out = values.out!;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "other-lp.csv"), ["tokenId,owner,amount,ownerExcluded", ...scan.positions.map((p) => `${p.tokenId},${p.owner},${p.amount},${p.ownerExcluded}`)].join("\n") + "\n");
  if (scan.skipped) console.log(`other LP positions: none checked (${scan.skipped})`);
  else console.log(`other LP positions: ${scan.positions.length} live in ${scan.pool}, ${others.length} with ${outside} raw of the token held by owners that aren't excluded. Pool account: balance ${scan.account!.poolBalance} = positions ${scan.account!.positionsTotal} + protocol fees ${scan.account!.protocolFees} + ${scan.account!.unexplained} unexplained`);
  const recorded = outside === 0n ? "none" : decision;
  if (recorded === undefined) {
    for (const p of others) console.error(`  position ${p.tokenId}: ${p.owner} holds ${p.amount}`);
    throw new DecisionNeeded(`DECISION NEEDED: ${outside} raw of the token sits in ${others.length} positions of the excluded pool ${scan.pool}, owned by addresses that aren't excluded (listed above and in ${join(out, "other-lp.csv")}). They are LPs, not the pool. Re-run with --other-lp include to credit each owner's amount to their leaf, or --other-lp exclude to leave it out with the pool. It's a ruling, not a setting: record who made it`);
  }
  const credits = recorded === "include" ? lpCredits(scan.positions) : [];
  const credited = recorded === "include" ? applyLpCredits(balances, scan.pool, credits) : 0n;

  const { included, excluded, includedTotal, excludedTotal } = partition(balances, new Set(exclusions.keys()));
  if (included.length === 0) throw new ReplayError("no holders left after exclusions: refusing to build an empty tree");
  if (includedTotal + excludedTotal !== totalSupply) throw new SelfCheckError(`SELF-CHECK FAILED: included ${includedTotal} + excluded ${excludedTotal} != totalSupply ${totalSupply}`);

  const tree = StandardMerkleTree.of(included.map(([a, b]) => [a, b.toString()]), ["address", "uint256"]);
  const holders = included.map(([address, balance]) => ({
    address,
    balance: balance.toString(),
    proof: tree.getProof([address, balance.toString()]),
  }));

  const { withCode: contracts, delegated } = await holdersWithCode(batchClient, included.map(([a]) => a), snapshotBlock);
  const delegatedSet = new Set(delegated.map(([a]) => a));
  const plainContracts = contracts.filter((a) => !delegatedSet.has(a));
  const delegatedTotal = delegated.reduce((s, [a]) => s + (balances.get(a) ?? 0n), 0n);
  const plainTotal = plainContracts.reduce((s, a) => s + (balances.get(a) ?? 0n), 0n);
  const decimals = await withRetry("decimals", mcRead<number>(mc, token, ERC20, "decimals")).catch(() => null);
  const human = (raw: bigint) => (decimals === null ? `${raw} raw` : `${formatUnits(raw, decimals)} (${raw} raw)`);

  writeFileSync(join(out, "snapshot.csv"), ["address,balance", ...included.map(([a, b]) => `${a},${b}`)].join("\n") + "\n");
  writeFileSync(
    join(out, "excluded.csv"),
    ["address,balance,reason", ...excluded.map(([a, b]) => `${a},${b},${exclusions.get(a)}`)].join("\n") + "\n",
  );
  writeFileSync(join(out, "lp-credits.csv"), ["address,amount", ...credits.map(([a, v]) => `${a},${v}`)].join("\n") + "\n");
  writeFileSync(join(out, "tree.json"), JSON.stringify(tree.dump(), null, 2) + "\n");
  writeFileSync(
    join(out, "proofs.json"),
    JSON.stringify(
      {
        chainId,
        token,
        snapshotBlock: snapshotBlock.toString(),
        creationBlock: creationBlock.toString(),
        root: tree.root,
        holderCount: holders.length,
        includedTotal: includedTotal.toString(),
        excludedTotal: excludedTotal.toString(),
        // Tools audit round 2, M-1 (M1.8): the excluded addresses themselves, so open-check can read each one's balanceOf and prove
        // that leaves + exclusions are the whole supply, and signers see who is left out. The LP pool's row is less its LP credits.
        // Round 3, M-1: every exclusion, a zero balance too, so an excluded owner of a pool position (a locker holding no tokens itself)
        // is on the list open-check holds the excluded-owner positions to. The rows still add up to excludedTotal.
        excluded: [...exclusions.keys()].map((address) => ({ address, balance: (balances.get(address) ?? 0n).toString(), reason: exclusions.get(address) ?? "" })),
        totalSupply: totalSupply.toString(),
        reconciled: { addresses: touched.length, logs: logs.length },
        otherLp: {
          decision: recorded,
          pool: scan.pool,
          positionManager: scan.positionManager,
          skipped: scan.skipped,
          kairoOutsideExcluded: outside.toString(),
          // R9-23 (format agreed with open-check, d5874e50): an unvaluable position stays here at kairo "0", with no credit row.
          positions: listedOtherPositions(scan.positions, scan.unvaluable).map((p) => ({ tokenId: p.tokenId.toString(), owner: p.owner, kairo: p.amount.toString(), credited: recorded === "include" })),
          credits: credits.map(([address, amount]) => ({ address, amount: amount.toString() })),
          excludedOwnerPositions: scan.positions.filter((p) => p.ownerExcluded).map((p) => ({ tokenId: p.tokenId.toString(), owner: p.owner, kairo: p.amount.toString() })),
          poolAccount: scan.account && { poolBalance: scan.account.poolBalance.toString(), positionsTotal: scan.account.positionsTotal.toString(), protocolFees: scan.account.protocolFees.toString(), unexplained: scan.account.unexplained.toString(), statedByHand: ackText ?? null },
        },
        // R9-23: positions whose valuation by the manager's own collect (recipient 0) reverted. Each stays in otherLp.positions or
        // otherLp.excludedOwnerPositions at kairo "0" with no credit row, and its KAIRO counts as unexplained in the pool's account.
        // Left out when there are none, so a file with no unvaluable position is byte-identical to one from before M1.10.
        ...unvaluableField(scan.unvaluable),
        holders,
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(join(out, "holder-contracts.csv"), ["address,balance", ...contracts.map((a) => `${a},${balances.get(a)}`)].join("\n") + "\n");
  // R9-22: the EIP-7702 delegated EOAs among them, with the contract each delegates to.
  writeFileSync(join(out, "holder-eip7702.csv"), ["address,balance,delegate", ...delegated.map(([a, d]) => `${a},${balances.get(a)},${d}`)].join("\n") + "\n");

  console.log(`logs replayed:     ${logs.length} in ${chunks} chunks, no log twice`);
  console.log(`root:              ${tree.root}`);
  console.log(`holder count:      ${holders.length}`);
  console.log(`included total:    ${includedTotal}`);
  console.log(`excluded total:    ${excludedTotal} across ${excluded.length} addresses with a balance`);
  console.log(`totalSupply:       ${totalSupply}`);
  console.log(`self-check:        PASS (included + excluded == totalSupply at block ${snapshotBlock})`);
  console.log(`other LP decision: ${recorded}${recorded === "include" ? `, ${credited} raw credited to ${credits.length} owners (lp-credits.csv)` : recorded === "exclude" ? `, ${outside} raw left out with the pool` : ""}`);
  console.log(`holders with code:  ${contracts.length} included holders have code (holder-contracts.csv): ${delegated.length} EIP-7702 delegated EOAs holding ${human(delegatedTotal)} (holder-eip7702.csv), and ${plainContracts.length} contracts holding ${human(plainTotal)}`);
  console.log(`reads:              ${mc.stats.calls} eth_calls in ${mc.stats.requests} Multicall3 aggregate3 requests`);
  if (scan.unvaluable.length > 0) console.log(`UNVALUABLE:         ${scan.unvaluable.length} positions couldn't be valued and are credited 0 (proofs.json "unvaluable"); see the warnings above`);
  if (plainContracts.length > 0) {
    console.log(`REVIEW BEFORE PUBLISHING: ${plainContracts.length} included holders are contracts (not EIP-7702 delegated EOAs, which are key-held wallets), listed in holder-contracts.csv with the ${delegated.length} delegated EOAs.`);
    console.log(`A pool or locker among them must be added to --exclusions (PRD section 3). A Safe is a legitimate holder.`);
  }
}

main().catch((error) => {
  if (error instanceof ReplayError) fail(2, error.message);
  if (error instanceof SelfCheckError) fail(3, error.message);
  if (error instanceof DecisionNeeded) fail(4, error.message);
  fail(1, safeMessage(error));
});
