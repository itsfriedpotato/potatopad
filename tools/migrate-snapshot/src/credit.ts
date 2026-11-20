/**
 * The snapshot's credit rules as one callable function (HH3): what every address is credited with at one block. The snapshot command
 * (snapshot.ts) runs it at the snapshot block and the checkpoint command (checkpoint.ts) at a checkpoint block, so the rules can't
 * drift between them. Moved here unchanged from snapshot.ts, except the owner ruling of 2026-11-20 on 0x...dEaD (below).
 *
 * Owner ruling 2026-11-20 (Review 10, accepted risk): balances and LP positions owned by 0x000000000000000000000000000000000000dEaD
 * are skipped, never a stop. dEaD is a built-in exclusion, so its wallet balance and its manager positions already stay out with the
 * excluded rows. A live position minted on the pool itself with dEaD as owner (anyone can mint one, and nobody can ever burn it) used
 * to stop the run with DIRECT_POSITION; it is now valued by the pool's own burn, read-only from dEaD, plus the fees the pool would
 * add on that burn (lib.ts directPositionValue), and that KAIRO counts as excluded in the pool's account (lib.ts accountPool's
 * deadDirect): dEaD gets no credit, and the run neither stops nor reports it as unexplained.
 */
import { decodeFunctionResult, encodeFunctionData, encodePacked, getAddress, keccak256, parseAbi, parseAbiItem, toEventSelector, type Abi, type Address, type Hex, type PublicClient } from "viem";
import {
  accountPool,
  applyLpCredits,
  applyTransfers,
  checkedLogFetch,
  checkMulticall3,
  createBatcher,
  DEAD,
  deadDirectPositions,
  DecisionNeeded,
  directPositionValue,
  eip7702Delegate,
  fetchRangesBatched,
  fetchTransferLogs,
  lpCredits,
  MULTICALL3,
  multicall3Send,
  NPM_ABI as NPM,
  ownerOrBurned,
  partition,
  positionValueCalldata,
  reconcileWithChain,
  ReplayError,
  SelfCheckError,
  tokenIdsForMints,
  touchedAddresses,
  withRetry,
  ZERO,
  type DeadDirectPosition,
  type LpPosition,
  type Partitioned,
  type PoolAccount,
  type TransferLike,
  type Unvaluable,
  valuePosition,
} from "./lib.js";

export const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const MINT = parseAbiItem("event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)");
const INCREASE_LIQUIDITY = parseAbiItem("event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)");
export const ERC20 = parseAbi(["function totalSupply() view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"]);
const POOL = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function protocolFees() view returns (uint128 token0, uint128 token1)",
  "function positions(bytes32 key) view returns (uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function feeGrowthGlobal0X128() view returns (uint256)",
  "function feeGrowthGlobal1X128() view returns (uint256)",
  "function ticks(int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet, uint256 feeGrowthOutside0X128, uint256 feeGrowthOutside1X128, int56 tickCumulativeOutside, uint160 secondsPerLiquidityOutsideX128, uint32 secondsOutside, bool initialized)",
  "function burn(int24 tickLower, int24 tickUpper, uint128 amount) returns (uint256 amount0, uint256 amount1)",
]);
/** R9-25: calls per aggregate3 eth_call. */
export const MULTICALL_BATCH = 200;
/** R9-25: calls per JSON-RPC batch (getCode, receipts, valuations), and getLogs ranges per batch. */
export const RPC_BATCH = 50;
export const LOG_BATCH = 10;

/** One aggregate3 batcher per run, at the run's block; `mcRead` decodes one call's answer, its failures its own. */
export type Batcher = ReturnType<typeof createBatcher>;
export const mcRead = <T>(mc: Batcher, address: Address, abi: Abi, functionName: string, args: readonly unknown[] = []) => async (): Promise<T> =>
  decodeFunctionResult({ abi, functionName, data: await mc.call({ target: address, callData: encodeFunctionData({ abi, functionName, args } as never) }) } as never) as T;

/** Lowest block at which the token has code. Needs an archive-capable endpoint, like the replay itself. */
export async function findCreationBlock(client: PublicClient, token: Address, latest: bigint): Promise<bigint> {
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
export async function inBatches<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

/**
 * Holders with code. PRD section 3 excludes every pool holding the token; only a human can tell a pool from a Safe. R9-22: an
 * EIP-7702 delegated EOA (code 0xef0100 || delegate) is a key-held wallet, so it is reported apart from the contracts.
 */
export async function holdersWithCode(client: PublicClient, holders: Address[], block: bigint): Promise<{ withCode: Address[]; delegated: Array<[Address, Address]> }> {
  const codes = await inBatches(holders, RPC_BATCH, (address) => withRetry(`getCode ${address}`, () => client.getCode({ address, blockNumber: block })));
  const withCode = holders.filter((_, i) => (codes[i] ?? "0x") !== "0x");
  const delegated: Array<[Address, Address]> = [];
  holders.forEach((a, i) => {
    const d = eip7702Delegate(codes[i]);
    if (d !== null) delegated.push([a, d]);
  });
  return { withCode, delegated };
}

export interface LpScan {
  pool: Address;
  positionManager: Address;
  skipped: string | null;
  positions: LpPosition[];
  account: PoolAccount | null;
  /** R9-23: positions whose valuation reverted, credited 0. */
  unvaluable: Unvaluable[];
  /** Owner ruling 2026-11-20: live positions minted on the pool itself with dEaD as owner, valued, excluded, never credited. */
  deadDirect: DeadDirectPosition[];
}

/**
 * Round 8 T15. Every position the manager holds in the pool at the run's block, valued as its owner would get it back. A Mint on the
 * pool by anyone but the manager is a position this tool can't value: if one is still live, it stops, unless its owner is dEaD
 * (owner ruling 2026-11-20, above). Then the pool's own balance proves the list is whole (lib.ts accountPool).
 */
async function scanPool(a: { client: PublicClient; batchClient: PublicClient; mc: Batcher; token: Address; pool: Address; positionManager: Address; from: bigint; snapshotBlock: bigint; chunk: bigint; exclusions: ReadonlySet<Address>; poolBalance: bigint; ackUnexplained?: bigint }): Promise<LpScan> {
  const { client, batchClient, mc, token, pool, positionManager: npm, snapshotBlock } = a;
  const at = { blockNumber: snapshotBlock };
  const code = (await withRetry(`getCode ${pool}`, () => client.getCode({ address: pool, ...at }))) ?? "0x";
  if (code === "0x") return { pool, positionManager: npm, skipped: `${pool} has no code at block ${snapshotBlock}, so it isn't a pool here`, positions: [], account: null, unvaluable: [], deadDirect: [] };
  // R9-25: through Multicall3 at the run's block. A call that fails is retried on its own and, if it persists, stops the run.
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
  // Owner ruling 2026-11-20: dEaD's live direct positions are skipped, valued below and counted as excluded, never a stop.
  const deadLive = deadDirectPositions(direct, directPositions, pool, npm);
  const deadDirect = await valueDeadDirect({ batchClient, read, pool, side, at, live: deadLive });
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

  // Burned by the run's block only if ownerOf and positions both revert; an endpoint failure is retried, then stops the run.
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
    // The manager's own exit, read-only from its owner (the manager checks the caller): principal at the run block's price,
    // plus every fee it has earned. R9-23: collect pays the zero address (the manager itself), and a revert is not fatal.
    const v = await valuePosition(tokenId, owner, side === 0 ? 0 : 1, async () => (await batchClient.call({ account: owner, to: npm, data: positionValueCalldata(tokenId, liquidity), ...at })).data);
    if (v.unvaluable) unvaluable.push(v.unvaluable);
    return { tokenId, owner, amount: v.amount, ownerExcluded: a.exclusions.has(owner) };
  });
  const positions = valued;
  unvaluable.sort((x, y) => (x.tokenId < y.tokenId ? -1 : x.tokenId > y.tokenId ? 1 : 0));
  // Printed before the pool's account, which counts their tokens as unexplained and may stop the run.
  for (const u of unvaluable) console.warn(`WARNING: position ${u.tokenId} of ${u.owner} can't be valued by the manager's own collect at block ${snapshotBlock} (${u.reason}). Credited 0, listed in proofs.json "unvaluable"; its tokens count as unexplained in the pool's account`);
  for (const d of deadDirect) console.log(`dEaD direct position: ticks ${d.tickLower}..${d.tickUpper} holds ${d.amount} raw of the token, minted on the pool itself with 0x...dEaD as owner. Skipped (owner ruling 2026-11-20): no credit, counted as excluded in the pool's account`);
  const [fees0, fees1] = await read<readonly [bigint, bigint]>(pool, POOL, "protocolFees");
  const account = accountPool({ poolBalance: a.poolBalance, positions, protocolFees: side === 0 ? fees0 : fees1, ackUnexplained: a.ackUnexplained, unvaluable, deadDirect: deadDirect.reduce((s, d) => s + d.amount, 0n) });
  return { pool, positionManager: npm, skipped: null, positions, account, unvaluable, deadDirect };
}

/**
 * Owner ruling 2026-11-20: what each of dEaD's live direct positions holds in the token at the run's block, exactly as the pool would
 * pay it on a full exit: the pool's own burn of all its liquidity, read-only (eth_call) from dEaD, which returns the principal, plus
 * the tokens already owed and the fees that burn would add (lib.ts directPositionValue, the pool's Position.update arithmetic). A burn
 * that reverts, or an answer that doesn't decode, stops the run: the amount would otherwise land in the pool's account as unexplained.
 */
async function valueDeadDirect(a: { batchClient: PublicClient; read: <T>(address: Address, abi: typeof POOL, functionName: string, args?: readonly unknown[]) => Promise<T>; pool: Address; side: number; at: { blockNumber: bigint }; live: Array<{ tickLower: number; tickUpper: number; p: readonly [bigint, bigint, bigint, bigint, bigint] }> }): Promise<DeadDirectPosition[]> {
  if (a.live.length === 0) return [];
  const { read, pool } = a;
  const [slot0, global0, global1] = await Promise.all([read<readonly [bigint, number]>(pool, POOL, "slot0"), read<bigint>(pool, POOL, "feeGrowthGlobal0X128"), read<bigint>(pool, POOL, "feeGrowthGlobal1X128")]);
  const out: DeadDirectPosition[] = [];
  for (const { tickLower, tickUpper, p } of a.live) {
    const [liquidity, last0, last1, owed0, owed1] = p;
    type Tick = readonly [bigint, bigint, bigint, bigint, bigint, bigint, number, boolean];
    const [lower, upper] = await Promise.all([read<Tick>(pool, POOL, "ticks", [tickLower]), read<Tick>(pool, POOL, "ticks", [tickUpper])]);
    let principal: readonly [bigint, bigint] = [0n, 0n];
    if (liquidity > 0n) {
      const data = encodeFunctionData({ abi: POOL, functionName: "burn", args: [tickLower, tickUpper, liquidity] });
      const r = await withRetry(`burn ${pool} ${tickLower}..${tickUpper} from dEaD`, async () => (await a.batchClient.call({ account: DEAD, to: pool, data, ...a.at })).data);
      try {
        principal = decodeFunctionResult({ abi: POOL, functionName: "burn", data: r ?? "0x" });
      } catch (error) {
        throw new ReplayError(`dEaD's direct position at ticks ${tickLower}..${tickUpper}: the pool's answer to its own burn doesn't decode, so it can't be counted as excluded`);
      }
    }
    const one = (s: 0 | 1) =>
      directPositionValue({ liquidity, tickCurrent: slot0[1], tickLower, tickUpper, feeGrowthGlobal: s === 0 ? global0 : global1, feeGrowthOutsideLower: s === 0 ? lower[2] : lower[3], feeGrowthOutsideUpper: s === 0 ? upper[2] : upper[3], feeGrowthInsideLast: s === 0 ? last0 : last1, tokensOwed: s === 0 ? owed0 : owed1, principal: principal[s] });
    out.push({ owner: DEAD, tickLower, tickUpper, amount: one(a.side === 0 ? 0 : 1) });
  }
  return out.sort((x, y) => x.tickLower - y.tickLower || x.tickUpper - y.tickUpper);
}

const INCREASE_LIQUIDITY_TOPIC = toEventSelector(INCREASE_LIQUIDITY);
/** The pool's key for a position: keccak256(abi.encodePacked(owner, tickLower, tickUpper)). */
function keccak256Packed(owner: Address, tickLower: number, tickUpper: number): Hex {
  return keccak256(encodePacked(["address", "int24", "int24"], [owner, tickLower, tickUpper]));
}

export interface CreditInput {
  client: PublicClient;
  batchClient: PublicClient;
  chainId: number;
  token: Address;
  /** The block whose state is credited (end of block). */
  block: bigint;
  /** The chain head, where Multicall3 is also checked. */
  latest: bigint;
  creationBlock: bigint;
  chunk: bigint;
  exclusions: ReadonlyMap<Address, string>;
  lpPool: Address | "none";
  positionManager: Address;
  decision?: "include" | "exclude";
  ackUnexplained?: bigint;
  /** Called with the pool scan before any decision is enforced (the snapshot writes other-lp.csv here). */
  onScan?: (scan: LpScan) => void;
  /** Where other-lp.csv was written, for the DECISION NEEDED message. */
  otherLpCsv?: string;
}

export interface Credited {
  mc: Batcher;
  logs: TransferLike[];
  chunks: number;
  totalSupply: bigint;
  touched: Address[];
  scan: LpScan;
  /** Positions whose owner isn't excluded and that hold some of the token. */
  others: LpPosition[];
  outside: bigint;
  recorded: "none" | "include" | "exclude";
  credits: Array<[Address, bigint]>;
  credited: bigint;
  /** The ledger after LP credits: wallet balance plus credited positions. */
  balances: Map<Address, bigint>;
  parts: Partitioned;
}

/**
 * Every address's credit at `block`, by the snapshot's rules: replay every Transfer from the creation block, hold the total to
 * totalSupply and every touched address to balanceOf, find and value every position in the LP pool and prove the pool's account whole,
 * apply the other-LP decision, and split the ledger into included and excluded. Every refusal is the snapshot's own.
 */
export async function computeCredits(a: CreditInput): Promise<Credited> {
  const { client, batchClient, token, block } = a;
  // R9-25: Multicall3 must be the pinned code at the head and at the run's block, or nothing is read through it.
  for (const at of [a.latest, block]) checkMulticall3(await withRetry(`getCode ${MULTICALL3} ${at}`, () => client.getCode({ address: MULTICALL3, blockNumber: at })), at);
  const mc = createBatcher(multicall3Send(async (data) => (await client.call({ to: MULTICALL3, data, blockNumber: block })).data), MULTICALL_BATCH);
  console.log(`chain ${a.chainId}, token ${token}, replaying blocks ${a.creationBlock}..${block} (chunk ${a.chunk}); reads batched through Multicall3 ${MULTICALL3} and JSON-RPC batches`);

  let chunks = 0;
  const logs = await fetchTransferLogs(
    (from, to) => batchClient.getLogs({ address: token, event: TRANSFER, fromBlock: from, toBlock: to, strict: true }),
    (l) => ({ from: l.args.from, to: l.args.to, value: l.args.value, blockNumber: l.blockNumber, logIndex: l.logIndex, transactionHash: l.transactionHash }),
    a.creationBlock,
    block,
    a.chunk,
    LOG_BATCH,
    undefined,
    () => {
      chunks++;
    },
  );

  const balances = new Map<Address, bigint>();
  applyTransfers(balances, logs);

  // The one check that catches a gap in the mints or burns, a rebasing token, or a token that moves balances silently.
  const totalSupply = await withRetry("totalSupply", () => client.readContract({ address: token, abi: ERC20, functionName: "totalSupply", blockNumber: block }));
  const replayedTotal = [...balances.values()].reduce((s, v) => s + v, 0n);
  if (replayedTotal !== totalSupply) {
    throw new SelfCheckError(`SELF-CHECK FAILED: the replayed balances sum to ${replayedTotal}, and totalSupply is ${totalSupply} (difference ${totalSupply - replayedTotal})`);
  }
  console.log(`supply self-check:  PASS (the replayed balances sum to totalSupply at block ${block})`);

  // Round 8 T15: a dropped or repeated transfer between two holders leaves the total alone. Every address against balanceOf.
  const touched = touchedAddresses(logs);
  const onChain = new Map<Address, bigint>();
  // R9-25: through Multicall3, MULTICALL_BATCH per eth_call. A balanceOf that fails is retried on its own, then stops the run: never 0.
  const read = await Promise.all(touched.map((address) => withRetry(`balanceOf ${address}`, mcRead<bigint>(mc, token, ERC20, "balanceOf", [address]))));
  touched.forEach((address, i) => onChain.set(address, read[i]));
  const mismatches = reconcileWithChain(balances, onChain, touched);
  if (mismatches.length > 0) {
    for (const m of mismatches.slice(0, 10)) console.error(`  ${m.address}: replayed ${m.replayed}, balanceOf ${m.onChain}`);
    throw new SelfCheckError(`RECONCILE FAILED: ${mismatches.length} of ${touched.length} addresses differ from balanceOf at block ${block}. Logs are missing or repeated, though the supply total agrees. Re-run, with a smaller --chunk or another endpoint`);
  }
  console.log(`reconciled:         PASS (${touched.length} addresses, every one equal to balanceOf at block ${block})`);

  // Round 8 T15: KAIRO in other LPs' positions in the excluded pool.
  const excludedSet = new Set(a.exclusions.keys());
  const scan: LpScan =
    a.lpPool === "none"
      ? { pool: ZERO, positionManager: a.positionManager, skipped: "--lp-pool none", positions: [], account: null, unvaluable: [], deadDirect: [] }
      : await scanPool({ client, batchClient, mc, token, pool: a.lpPool, positionManager: a.positionManager, from: a.creationBlock, snapshotBlock: block, chunk: a.chunk, exclusions: excludedSet, poolBalance: balances.get(a.lpPool) ?? 0n, ackUnexplained: a.ackUnexplained });
  const others = scan.positions.filter((p) => !p.ownerExcluded && p.amount > 0n);
  const outside = others.reduce((s, p) => s + p.amount, 0n);
  a.onScan?.(scan);
  if (scan.skipped) console.log(`other LP positions: none checked (${scan.skipped})`);
  else console.log(`other LP positions: ${scan.positions.length} live in ${scan.pool}, ${others.length} with ${outside} raw of the token held by owners that aren't excluded. Pool account: balance ${scan.account!.poolBalance} = positions ${scan.account!.positionsTotal} + protocol fees ${scan.account!.protocolFees}${scan.account!.deadDirect > 0n ? ` + dEaD's direct positions ${scan.account!.deadDirect} (excluded)` : ""} + ${scan.account!.unexplained} unexplained`);
  const recorded = outside === 0n ? "none" : a.decision;
  if (recorded === undefined) {
    for (const p of others) console.error(`  position ${p.tokenId}: ${p.owner} holds ${p.amount}`);
    throw new DecisionNeeded(`DECISION NEEDED: ${outside} raw of the token sits in ${others.length} positions of the excluded pool ${scan.pool}, owned by addresses that aren't excluded (listed above and in ${a.otherLpCsv ?? "other-lp.csv"}). They are LPs, not the pool. Re-run with --other-lp include to credit each owner's amount to their leaf, or --other-lp exclude to leave it out with the pool. It's a ruling, not a setting: record who made it`);
  }
  const credits = recorded === "include" ? lpCredits(scan.positions) : [];
  const credited = recorded === "include" ? applyLpCredits(balances, scan.pool, credits) : 0n;

  const parts = partition(balances, excludedSet);
  if (parts.included.length === 0) throw new ReplayError("no holders left after exclusions: refusing to build an empty tree");
  if (parts.includedTotal + parts.excludedTotal !== totalSupply) throw new SelfCheckError(`SELF-CHECK FAILED: included ${parts.includedTotal} + excluded ${parts.excludedTotal} != totalSupply ${totalSupply}`);
  return { mc, logs, chunks, totalSupply, touched, scan, others, outside, recorded, credits, credited, balances, parts };
}
