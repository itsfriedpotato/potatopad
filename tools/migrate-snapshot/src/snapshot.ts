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
 * Exit codes: 0 ok; 1 bad input or RPC failure; 2 replay inconsistency (negative balance, a repeated or stray log, malformed
 * exclusions, an empty tree, a position that can't be named or valued); 3 a self-check against the chain failed (supply, a
 * balance, the pool's account); 4 a decision is needed (--other-lp). The RPC URL comes only from the environment and is never printed.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { createPublicClient, decodeFunctionResult, encodeFunctionData, encodePacked, getAddress, http, isAddress, keccak256, maxUint128, maxUint256, parseAbi, parseAbiItem, toEventSelector, type Address, type Hex, type PublicClient } from "viem";
import {
  accountPool,
  applyLpCredits,
  applyTransfers,
  ARC_V3_POSITION_MANAGER,
  checkLogSet,
  checkLogsInRange,
  DecisionNeeded,
  DEFAULT_EXCLUSIONS,
  fetchInChunks,
  KAIRO_V3_POOL,
  lpCredits,
  ownerOrBurned,
  partition,
  readExclusions,
  reconcileWithChain,
  ReplayError,
  safeMessage,
  SelfCheckError,
  tokenIdsForMints,
  touchedAddresses,
  withRetry,
  ZERO,
  type LpPosition,
  type PoolAccount,
  type TransferLike,
} from "./lib.js";

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const MINT = parseAbiItem("event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)");
const INCREASE_LIQUIDITY = parseAbiItem("event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)");
const ERC20 = parseAbi(["function totalSupply() view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);
const POOL = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function protocolFees() view returns (uint128 token0, uint128 token1)",
  "function positions(bytes32 key) view returns (uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
]);
const NPM = parseAbi([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
  "function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)",
  "function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
]);
const CONCURRENCY = 16;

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

async function inBatches<T, R>(items: readonly T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += CONCURRENCY) out.push(...(await Promise.all(items.slice(i, i + CONCURRENCY).map(fn))));
  return out;
}

/** Holders with code. PRD section 3 excludes every pool holding the token; only a human can tell a pool from a Safe. */
async function holdersWithCode(client: PublicClient, holders: Address[], block: bigint): Promise<Address[]> {
  const codes = await inBatches(holders, (address) => withRetry(`getCode ${address}`, () => client.getCode({ address, blockNumber: block })));
  return holders.filter((_, i) => (codes[i] ?? "0x") !== "0x");
}

interface LpScan {
  pool: Address;
  positionManager: Address;
  skipped: string | null;
  positions: LpPosition[];
  account: PoolAccount | null;
}

/**
 * Round 8 T15. Every position the manager holds in the pool at the snapshot block, valued as its owner would get it back. A Mint
 * on the pool by anyone but the manager is a position this tool can't value: if one is still live, it stops. Then the pool's own
 * balance proves the list is whole (lib.ts accountPool).
 */
async function scanPool(a: { client: PublicClient; token: Address; pool: Address; positionManager: Address; from: bigint; snapshotBlock: bigint; chunk: bigint; exclusions: ReadonlySet<Address>; poolBalance: bigint; ackUnexplained?: bigint }): Promise<LpScan> {
  const { client, token, pool, positionManager: npm, snapshotBlock } = a;
  const at = { blockNumber: snapshotBlock };
  const code = (await withRetry(`getCode ${pool}`, () => client.getCode({ address: pool, ...at }))) ?? "0x";
  if (code === "0x") return { pool, positionManager: npm, skipped: `${pool} has no code at block ${snapshotBlock}, so it isn't a pool here`, positions: [], account: null };
  const read = <T>(address: Address, abi: typeof POOL | typeof NPM, functionName: string, args: readonly unknown[] = []) =>
    withRetry(`${functionName} ${address}`, () => client.readContract({ address, abi, functionName: functionName as never, args: args as never, ...at }) as Promise<T>);
  const [token0, token1, fee] = await Promise.all([read<Address>(pool, POOL, "token0"), read<Address>(pool, POOL, "token1"), read<number>(pool, POOL, "fee")]);
  const side = getAddress(token0) === token ? 0 : getAddress(token1) === token ? 1 : -1;
  if (side < 0) throw new ReplayError(`--lp-pool ${pool} trades ${token0} and ${token1}, not ${token}. Name this token's pool, or --lp-pool none`);
  if (!a.exclusions.has(pool)) throw new ReplayError(`--lp-pool ${pool} isn't excluded, so its KAIRO would be counted twice. List it in --exclusions`);

  const mints = await fetchInChunks(a.from, snapshotBlock, a.chunk, async (from, to) => {
    const found = await client.getLogs({ address: pool, event: MINT, fromBlock: from, toBlock: to, strict: true });
    checkLogsInRange(found, from, to);
    return found.map((l) => ({ owner: getAddress(l.args.owner), sender: getAddress(l.args.sender), tickLower: l.args.tickLower, tickUpper: l.args.tickUpper, transactionHash: l.transactionHash, logIndex: l.logIndex }));
  });
  // Positions minted on the pool by anyone but the manager. Their key is (owner, ticks), so the pool says if one is still live.
  const direct = [...new Map(mints.filter((m) => m.owner !== npm).map((m) => [`${m.owner}:${m.tickLower}:${m.tickUpper}`, m])).values()];
  for (const m of direct) {
    const key = keccak256Packed(m.owner, m.tickLower, m.tickUpper);
    const [liquidity, , , owed0, owed1] = await read<readonly [bigint, bigint, bigint, bigint, bigint]>(pool, POOL, "positions", [key]);
    if (liquidity !== 0n || owed0 !== 0n || owed1 !== 0n) throw new ReplayError(`DIRECT_POSITION: ${m.owner} holds a live position in ${pool} at ticks ${m.tickLower}..${m.tickUpper}, minted on the pool itself, not through ${npm}. This tool can only value the manager's positions, so it can't say how much of the pool is theirs`);
  }
  const managed = mints.filter((m) => m.owner === npm);
  const receipts = new Map<string, Array<{ address: Address; logIndex: number; tokenId: bigint | null }>>();
  const hashes = [...new Set(managed.map((m) => m.transactionHash.toLowerCase()))] as Hex[];
  await inBatches(hashes, async (hash) => {
    // M1.8 Step 7: under this many reads at once the endpoint twice answered "receipt not found" four times running for a mined Mint
    // (0xb29ef23c... and 0x48af604f..., both returned at once when asked again). A receipt gets 8 attempts over about 2 minutes; past
    // that the run still stops, it never goes on without the receipt.
    const r = await withRetry(`receipt ${hash}`, () => client.getTransactionReceipt({ hash }), 8, 1_000);
    receipts.set(
      hash,
      r.logs
        .filter((l) => getAddress(l.address) === npm && l.topics[0] === INCREASE_LIQUIDITY_TOPIC)
        .map((l) => ({ address: getAddress(l.address), logIndex: l.logIndex, tokenId: l.topics[1] ? BigInt(l.topics[1]) : null })),
    );
  });
  const tokenIds = tokenIdsForMints(managed, receipts);

  const valued = await inBatches(tokenIds, async (tokenId): Promise<LpPosition | null> => {
    // Burned by the snapshot block only if ownerOf and positions both revert; an endpoint failure is retried, then stops the run.
    const owner = await ownerOrBurned(
      tokenId,
      () => client.readContract({ address: npm, abi: NPM, functionName: "ownerOf", args: [tokenId], ...at }),
      () => client.readContract({ address: npm, abi: NPM, functionName: "positions", args: [tokenId], ...at }),
    );
    if (owner === null) return null;
    const p = await read<readonly [bigint, Address, Address, Address, number, number, number, bigint, bigint, bigint, bigint, bigint]>(npm, NPM, "positions", [tokenId]);
    const [, , p0, p1, pFee, , , liquidity, , , owed0, owed1] = p;
    if (getAddress(p0) !== getAddress(token0) || getAddress(p1) !== getAddress(token1) || pFee !== fee) throw new ReplayError(`position ${tokenId} is in ${p0}/${p1} fee ${pFee}, not this pool, though its Mint was on ${pool}`);
    if (liquidity === 0n && owed0 === 0n && owed1 === 0n) return { tokenId, owner, amount: 0n, ownerExcluded: a.exclusions.has(owner) };
    // The manager's own exit, read-only from its owner: principal at the snapshot block's price, plus every fee it has earned.
    const calls: Hex[] = [];
    if (liquidity > 0n) calls.push(encodeFunctionData({ abi: NPM, functionName: "decreaseLiquidity", args: [{ tokenId, liquidity, amount0Min: 0n, amount1Min: 0n, deadline: maxUint256 }] }));
    calls.push(encodeFunctionData({ abi: NPM, functionName: "collect", args: [{ tokenId, recipient: owner, amount0Max: maxUint128, amount1Max: maxUint128 }] }));
    let results: readonly Hex[];
    try {
      const { data } = await withRetry(`value position ${tokenId}`, () => client.call({ account: owner, to: npm, data: encodeFunctionData({ abi: NPM, functionName: "multicall", args: [calls] }), ...at }));
      results = decodeFunctionResult({ abi: NPM, functionName: "multicall", data: data ?? "0x" });
    } catch (error) {
      throw new ReplayError(`position ${tokenId} of ${owner} couldn't be valued by the manager's own collect at block ${snapshotBlock}: ${safeMessage(error)}`);
    }
    const [c0, c1] = decodeFunctionResult({ abi: NPM, functionName: "collect", data: results[results.length - 1] });
    return { tokenId, owner, amount: side === 0 ? c0 : c1, ownerExcluded: a.exclusions.has(owner) };
  });
  const positions = valued.filter((p): p is LpPosition => p !== null);
  const [fees0, fees1] = await read<readonly [bigint, bigint]>(pool, POOL, "protocolFees");
  const account = accountPool({ poolBalance: a.poolBalance, positions, protocolFees: side === 0 ? fees0 : fees1, ackUnexplained: a.ackUnexplained });
  return { pool, positionManager: npm, skipped: null, positions, account };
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
  const latest = await withRetry("getBlockNumber", () => client.getBlockNumber());
  if (snapshotBlock > latest) fail(1, `snapshot block ${snapshotBlock} is beyond the chain head ${latest}`);

  const creationBlock =
    values["creation-block"] !== undefined ? BigInt(values["creation-block"]) : await findCreationBlock(client, token, snapshotBlock);
  if (creationBlock > snapshotBlock) fail(1, `creation block ${creationBlock} is after the snapshot block ${snapshotBlock}`);
  const chainId = await withRetry("getChainId", () => client.getChainId());
  console.log(`chain ${chainId}, token ${token}, replaying blocks ${creationBlock}..${snapshotBlock} (chunk ${chunk})`);

  let chunks = 0;
  const logs = await fetchInChunks<TransferLike>(
    creationBlock,
    snapshotBlock,
    chunk,
    async (from, to) => {
      const found = await client.getLogs({ address: token, event: TRANSFER, fromBlock: from, toBlock: to, strict: true });
      checkLogsInRange(found, from, to);
      return found.map((l) => ({
        from: l.args.from,
        to: l.args.to,
        value: l.args.value,
        blockNumber: l.blockNumber,
        logIndex: l.logIndex,
        transactionHash: l.transactionHash,
      }));
    },
    () => {
      chunks++;
    },
  );
  checkLogSet(logs);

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
  const read = await inBatches(touched, (address) => withRetry(`balanceOf ${address}`, () => client.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [address], blockNumber: snapshotBlock })));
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
      ? { pool: ZERO, positionManager: getAddress(npmText), skipped: "--lp-pool none", positions: [], account: null }
      : await scanPool({ client, token, pool: getAddress(lpPoolText), positionManager: getAddress(npmText), from: creationBlock, snapshotBlock, chunk, exclusions: new Set(exclusions.keys()), poolBalance: balances.get(getAddress(lpPoolText)) ?? 0n, ackUnexplained: ackText === undefined ? undefined : BigInt(ackText) });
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

  const contracts = await holdersWithCode(client, included.map(([a]) => a), snapshotBlock);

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
          positions: others.map((p) => ({ tokenId: p.tokenId.toString(), owner: p.owner, kairo: p.amount.toString(), credited: recorded === "include" })),
          credits: credits.map(([address, amount]) => ({ address, amount: amount.toString() })),
          excludedOwnerPositions: scan.positions.filter((p) => p.ownerExcluded).map((p) => ({ tokenId: p.tokenId.toString(), owner: p.owner, kairo: p.amount.toString() })),
          poolAccount: scan.account && { poolBalance: scan.account.poolBalance.toString(), positionsTotal: scan.account.positionsTotal.toString(), protocolFees: scan.account.protocolFees.toString(), unexplained: scan.account.unexplained.toString(), statedByHand: ackText ?? null },
        },
        holders,
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(join(out, "holder-contracts.csv"), ["address,balance", ...contracts.map((a) => `${a},${balances.get(a)}`)].join("\n") + "\n");

  console.log(`logs replayed:     ${logs.length} in ${chunks} chunks, no log twice`);
  console.log(`root:              ${tree.root}`);
  console.log(`holder count:      ${holders.length}`);
  console.log(`included total:    ${includedTotal}`);
  console.log(`excluded total:    ${excludedTotal} across ${excluded.length} addresses with a balance`);
  console.log(`totalSupply:       ${totalSupply}`);
  console.log(`self-check:        PASS (included + excluded == totalSupply at block ${snapshotBlock})`);
  console.log(`other LP decision: ${recorded}${recorded === "include" ? `, ${credited} raw credited to ${credits.length} owners (lp-credits.csv)` : recorded === "exclude" ? `, ${outside} raw left out with the pool` : ""}`);
  if (contracts.length > 0) {
    console.log(`REVIEW BEFORE PUBLISHING: ${contracts.length} included holders have code, listed in holder-contracts.csv.`);
    console.log(`A pool or locker among them must be added to --exclusions (PRD section 3). A Safe is a legitimate holder.`);
  }
}

main().catch((error) => {
  if (error instanceof ReplayError) fail(2, error.message);
  if (error instanceof SelfCheckError) fail(3, error.message);
  if (error instanceof DecisionNeeded) fail(4, error.message);
  fail(1, safeMessage(error));
});
