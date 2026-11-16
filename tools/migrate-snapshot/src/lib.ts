import { readFileSync } from "node:fs";
import { getAddress, isAddress, type Address, type Hex } from "viem";

export const ZERO: Address = "0x0000000000000000000000000000000000000000";
export const DEAD: Address = "0x000000000000000000000000000000000000dEaD";
/** The KAIRO v3 pool (PRD section 3). */
export const KAIRO_V3_POOL: Address = "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db";
/** The Arc v4 singleton (ARC_V4_NOTES.md). Excluded whatever it holds, which is PRD section 3's "if it holds any". */
export const ARC_V4_POOL_MANAGER: Address = "0x8366a39CC670B4001A1121B8F6A443A643e40951";
/** The shared Uniswap V3 position manager on Arc, which minted every KAIRO pool position (docs/migrate/M1_1_REPORT.md). */
export const ARC_V3_POSITION_MANAGER: Address = "0x39654A85A4C05127f5Fd6ED22CAeC077A0fB1377";

export const DEFAULT_EXCLUSIONS: ReadonlyArray<readonly [Address, string]> = [
  [ZERO, "zero address"],
  [DEAD, "burn address"],
  [KAIRO_V3_POOL, "KAIRO v3 pool"],
  [ARC_V4_POOL_MANAGER, "Arc v4 PoolManager"],
];

export interface TransferLike {
  from: Address;
  to: Address;
  value: bigint;
  blockNumber: bigint;
  logIndex: number;
  /** Round 8 T15: what tells a repeated log from a second, real transfer. */
  transactionHash: Hex;
}

export class ReplayError extends Error {}
/** Exit 3: the replay disagrees with the chain's own numbers. */
export class SelfCheckError extends Error {}
/** Exit 4: the replay is sound, and a person must decide something before a root can exist. */
export class DecisionNeeded extends Error {}

/**
 * Round 8 T15. The supply check can't see a dropped or repeated transfer between two holders: the total doesn't move. So the set
 * of logs is checked first: no log twice, by transaction and log index, and none at the same place in a block. Log indexes count
 * every log in a block, so a token's own logs are never consecutive, and a gap in them proves nothing. A dropped log is caught
 * after the replay instead, by reconcileWithChain.
 */
export function checkLogSet(logs: readonly TransferLike[]): void {
  const byTx = new Set<string>();
  const byPlace = new Set<string>();
  for (const log of logs) {
    if (typeof log.transactionHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash)) throw new ReplayError(`a log at block ${log.blockNumber} index ${log.logIndex} has no transaction hash`);
    const tx = `${log.transactionHash.toLowerCase()}:${log.logIndex}`;
    const place = `${log.blockNumber}:${log.logIndex}`;
    if (byTx.has(tx)) throw new ReplayError(`DUPLICATE_LOG: transaction ${log.transactionHash} log ${log.logIndex} came back twice. The endpoint repeated a log, so this replay would count one transfer twice`);
    if (byPlace.has(place)) throw new ReplayError(`DUPLICATE_LOG: two different logs claim block ${log.blockNumber} index ${log.logIndex}. The endpoint is inconsistent`);
    byTx.add(tx);
    byPlace.add(place);
  }
}

/** A log the endpoint returned for a range it wasn't asked about is a broken endpoint, not a transfer. */
export function checkLogsInRange(logs: ReadonlyArray<{ blockNumber: bigint | null; removed?: boolean }>, from: bigint, to: bigint): void {
  for (const log of logs) {
    if (log.removed === true) throw new ReplayError(`the endpoint returned a removed log between blocks ${from} and ${to}`);
    if (log.blockNumber === null || log.blockNumber < from || log.blockNumber > to) throw new ReplayError(`the endpoint returned a log at block ${log.blockNumber} for blocks ${from}..${to}`);
  }
}

/** Every address any log touched, the zero address aside, including those the replay leaves at zero. */
export function touchedAddresses(logs: readonly TransferLike[]): Address[] {
  const seen = new Set<Address>();
  for (const log of logs) {
    for (const a of [getAddress(log.from), getAddress(log.to)]) if (a !== ZERO) seen.add(a);
  }
  return [...seen].sort();
}

export interface BalanceMismatch {
  address: Address;
  replayed: bigint;
  onChain: bigint;
}

/**
 * Round 8 T15: each replayed balance against the token's own balanceOf at the snapshot block, for every address a log touched. A
 * dropped or repeated transfer between two holders moves both of their balances, so it can't pass this, whatever the total does.
 * With the supply check, it also covers addresses no log names: the ledger then sums to the supply, so they hold nothing.
 */
export function reconcileWithChain(balances: ReadonlyMap<Address, bigint>, onChain: ReadonlyMap<Address, bigint>, addresses: readonly Address[]): BalanceMismatch[] {
  const out: BalanceMismatch[] = [];
  for (const address of addresses) {
    const replayed = balances.get(address) ?? 0n;
    const chain = onChain.get(address);
    if (chain === undefined) throw new ReplayError(`no on-chain balance was read for ${address}`);
    if (replayed !== chain) out.push({ address, replayed, onChain: chain });
  }
  return out;
}

// ---- round 8 T15: KAIRO held in other LPs' positions in the excluded pool

export interface LpPosition {
  tokenId: bigint;
  owner: Address;
  /** What the owner would get back in the token, principal and fees, if they closed the position at the snapshot block. */
  amount: bigint;
  /** True when the owner is itself excluded (the FeeLocker): then this KAIRO is out with the pool, whatever is decided. */
  ownerExcluded: boolean;
}

export interface PoolAccount {
  poolBalance: bigint;
  positionsTotal: bigint;
  protocolFees: bigint;
  /** poolBalance less every position and the protocol fees. Rounding dust, or KAIRO no position explains. */
  unexplained: bigint;
}

/** Below this, unexplained KAIRO in the pool is the pool's rounding: each position and swap rounds down by a few raw units. */
export const POOL_DUST_RAW = 10n ** 12n;

/**
 * Proves the position list is whole: every raw unit of the token in the pool is a position's, the protocol's, or dust. A position
 * the scan missed would show here as unexplained, and so would a plain transfer into the pool, which no tool can tell apart. Past
 * the dust the exact amount must be stated, after someone has found out which it is.
 */
export function accountPool(a: { poolBalance: bigint; positions: readonly LpPosition[]; protocolFees: bigint; ackUnexplained?: bigint }): PoolAccount {
  const positionsTotal = a.positions.reduce((s, p) => s + p.amount, 0n);
  const unexplained = a.poolBalance - positionsTotal - a.protocolFees;
  if (unexplained < 0n) throw new SelfCheckError(`POOL_OVERCOUNTED: the positions (${positionsTotal}) and protocol fees (${a.protocolFees}) come to more than the pool holds (${a.poolBalance}). A position was counted twice`);
  if (a.ackUnexplained !== undefined && a.ackUnexplained !== unexplained) throw new SelfCheckError(`POOL_UNEXPLAINED: --ack-pool-unexplained-raw ${a.ackUnexplained} isn't what the pool holds beyond its positions and fees: ${unexplained}`);
  if (unexplained > POOL_DUST_RAW && a.ackUnexplained === undefined) {
    throw new SelfCheckError(`POOL_UNEXPLAINED: the pool holds ${unexplained} raw more than every position found and its protocol fees, past ${POOL_DUST_RAW} of rounding. Either the scan missed a position, and its owner would be left out, or someone sent the token straight to the pool. Find out which before anything else: re-run first (M1.8: a missed position gave a different figure on each run), then tools/migrate-checks/scripts/explain-pool-inflow.ts --block <this block> totals what was sent straight to the pool. Only if that total is this figure, state it with --ack-pool-unexplained-raw ${unexplained}`);
  }
  return { poolBalance: a.poolBalance, positionsTotal, protocolFees: a.protocolFees, unexplained };
}

/** Sums the credit per owner for the positions whose owner isn't excluded. Owner order, so the output is reproducible. */
export function lpCredits(positions: readonly LpPosition[]): Array<[Address, bigint]> {
  const per = new Map<Address, bigint>();
  for (const p of positions) if (!p.ownerExcluded && p.amount > 0n) per.set(p.owner, (per.get(p.owner) ?? 0n) + p.amount);
  return [...per.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1));
}

/**
 * Moves each credit from the pool's excluded balance to its owner's, so the owner's leaf is wallet plus position, and the supply
 * check still sums to totalSupply. Runs after reconcileWithChain, which must see the replay as the chain does.
 */
export function applyLpCredits(balances: Map<Address, bigint>, pool: Address, credits: ReadonlyArray<[Address, bigint]>): bigint {
  const total = credits.reduce((s, [, v]) => s + v, 0n);
  const held = balances.get(pool) ?? 0n;
  if (total > held) throw new SelfCheckError(`the credits (${total}) come to more than the pool holds (${held})`);
  balances.set(pool, held - total);
  for (const [owner, amount] of credits) {
    if (owner === pool || owner === ZERO) throw new ReplayError(`a position owner can't be ${owner}`);
    balances.set(owner, (balances.get(owner) ?? 0n) + amount);
  }
  return total;
}

/**
 * The tokenId each of the manager's Mint logs on the pool belongs to: the manager's IncreaseLiquidity that follows it in the same
 * transaction. NonfungiblePositionManager calls pool.mint, then logs IncreaseLiquidity for that token, so a Mint is matched to the
 * first one after it. A Mint with none after it is refused: the scan must know every position.
 */
export function tokenIdsForMints(mints: ReadonlyArray<{ transactionHash: Hex; logIndex: number }>, receipts: ReadonlyMap<string, ReadonlyArray<{ address: Address; logIndex: number; tokenId: bigint | null }>>): bigint[] {
  const ids = new Set<bigint>();
  for (const mint of mints) {
    const logs = receipts.get(mint.transactionHash.toLowerCase());
    if (!logs) throw new ReplayError(`no receipt was read for ${mint.transactionHash}`);
    const next = [...logs].filter((l) => l.logIndex > mint.logIndex && l.tokenId !== null).sort((a, b) => a.logIndex - b.logIndex)[0];
    if (!next || next.tokenId === null) throw new ReplayError(`the pool's Mint at ${mint.transactionHash} log ${mint.logIndex} has no IncreaseLiquidity after it from the position manager, so its position can't be named`);
    ids.add(next.tokenId);
  }
  return [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Applies Transfer logs to a balance ledger, in chain order.
 * Mints and burns touch no ledger entry for the zero address: a burn to zero leaves totalSupply, so
 * crediting zero with it would break the supply check. A balance going negative means logs are missing.
 */
export function applyTransfers(balances: Map<Address, bigint>, logs: readonly TransferLike[]): void {
  const ordered = [...logs].sort((a, b) =>
    a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
  );
  for (const log of ordered) {
    const from = getAddress(log.from);
    const to = getAddress(log.to);
    if (from !== ZERO) {
      const next = (balances.get(from) ?? 0n) - log.value;
      if (next < 0n) {
        throw new ReplayError(
          `balance of ${from} went negative at block ${log.blockNumber} log ${log.logIndex}: logs are missing ` +
            `or the replay started after the token's creation`,
        );
      }
      balances.set(from, next);
    }
    if (to !== ZERO) balances.set(to, (balances.get(to) ?? 0n) + log.value);
  }
}

export interface Partitioned {
  included: Array<[Address, bigint]>;
  excluded: Array<[Address, bigint]>;
  includedTotal: bigint;
  excludedTotal: bigint;
}

/** Splits the ledger. Sorted by balance descending then address, so the tree is reproducible. */
export function partition(balances: Map<Address, bigint>, exclusions: ReadonlySet<Address>): Partitioned {
  const included: Array<[Address, bigint]> = [];
  const excluded: Array<[Address, bigint]> = [];
  let includedTotal = 0n;
  let excludedTotal = 0n;
  for (const [address, balance] of balances) {
    if (balance === 0n) continue;
    if (exclusions.has(address)) {
      excluded.push([address, balance]);
      excludedTotal += balance;
    } else {
      included.push([address, balance]);
      includedTotal += balance;
    }
  }
  const order = (a: [Address, bigint], b: [Address, bigint]) =>
    a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : a[1] > b[1] ? -1 : 1;
  included.sort(order);
  excluded.sort(order);
  return { included, excluded, includedTotal, excludedTotal };
}

/**
 * Exclusions file: one address per line, optional `# comment`. A malformed line is fatal: silently
 * skipping one would put a pool or a locker into the snapshot.
 */
export function parseExclusions(text: string): Array<[Address, string]> {
  const out: Array<[Address, string]> = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const [value, ...comment] = raw.split("#");
    const trimmed = value.trim();
    if (trimmed === "") return;
    if (!isAddress(trimmed, { strict: false })) {
      throw new ReplayError(`exclusions line ${index + 1} is not an address: ${JSON.stringify(trimmed)}`);
    }
    out.push([getAddress(trimmed), comment.join("#").trim() || "owner-listed"]);
  });
  return out;
}

export function readExclusions(path: string): Array<[Address, string]> {
  return parseExclusions(readFileSync(path, "utf8"));
}

/**
 * viem error messages embed the request URL, and a provider URL usually carries an API key. Everything
 * printed about an RPC failure goes through here, so the key cannot reach a log.
 */
export function safeMessage(error: unknown): string {
  const shortMessage = (error as { shortMessage?: unknown })?.shortMessage;
  const message = typeof shortMessage === "string" ? shortMessage : error instanceof Error ? error.message : String(error);
  const url = process.env.ARC_RPC_URL;
  const scrubbed = url ? message.split(url).join("<ARC_RPC_URL>") : message;
  return scrubbed.replace(/https?:\/\/\S+/g, "<url>").replace(/wss?:\/\/\S+/g, "<url>");
}

/**
 * True when the endpoint says "slow down", not "ask for less". viem reports code -32005 as "Request exceeds
 * defined limit" with the provider's text in `details`, and some providers use -32005 for an oversized range,
 * so the text decides.
 */
export function isRateLimit(error: unknown): boolean {
  const e = error as { status?: unknown; details?: unknown; shortMessage?: unknown; message?: unknown; cause?: unknown };
  const text = [e?.details, e?.shortMessage, e?.message].filter((t) => typeof t === "string").join(" ").toLowerCase();
  if (e?.status === 429 || text.includes("rate limit") || text.includes("too many requests")) return true;
  return e?.cause !== undefined && e.cause !== error ? isRateLimit(e.cause) : false;
}

const RATE_LIMIT_WAITS = 12;
const RATE_LIMIT_MAX_WAIT_MS = 30_000;

/**
 * Retries with backoff. Used for every RPC read, since the replay spans thousands of calls. A rate limit is waited
 * out and does not use up an attempt: measured on a public Arc endpoint, treating one as a failure halves a good
 * chunk down to a single block and then aborts the run.
 */
export async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 4, baseDelayMs = 300): Promise<T> {
  let last: unknown;
  let waits = 0;
  for (let attempt = 1; attempt <= attempts; ) {
    try {
      return await fn();
    } catch (error) {
      last = error;
      if (isRateLimit(error) && waits < RATE_LIMIT_WAITS) {
        await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** waits, RATE_LIMIT_MAX_WAIT_MS)));
        waits++;
        continue;
      }
      if (attempt < attempts) await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** (attempt - 1)));
      attempt++;
    }
  }
  throw new ReplayError(`${label} failed after ${attempts} attempts: ${safeMessage(last)}`);
}

/**
 * Fetches [from, to] in chunks. A chunk that keeps failing is halved, because providers cap ranges and
 * result sizes (a rate limit is waited out in withRetry and never halves); only a single-block failure is fatal, and that aborts the run rather than leave a gap.
 */
export async function fetchInChunks<T>(
  from: bigint,
  to: bigint,
  chunkSize: bigint,
  fetch: (from: bigint, to: bigint) => Promise<T[]>,
  onChunk?: (from: bigint, to: bigint, count: number) => void,
  retry: { attempts: number; baseDelayMs: number } = { attempts: 3, baseDelayMs: 200 },
): Promise<T[]> {
  const out: T[] = [];
  let cursor = from;
  let size = chunkSize;
  while (cursor <= to) {
    const end = cursor + size - 1n < to ? cursor + size - 1n : to;
    try {
      const logs = await withRetry(`logs ${cursor}-${end}`, () => fetch(cursor, end), retry.attempts, retry.baseDelayMs);
      out.push(...logs);
      onChunk?.(cursor, end, logs.length);
      cursor = end + 1n;
    } catch (error) {
      if (size === 1n) throw error;
      size = size / 2n > 0n ? size / 2n : 1n;
    }
  }
  return out;
}

/**
 * True when the call reached the contract and it reverted, as opposed to the endpoint failing (viem's error names, through every cause).
 * Tools audit round 2, L-1: viem's getContractError also wraps a JSON-RPC -32603 ("internal error", e.g. an upstream timeout) in a
 * ContractFunctionRevertedError, keeping the original as its cause. So any -32603 in the chain is an endpoint failure: it is retried,
 * and if it persists the run stops. An endpoint that reports real reverts as -32603 therefore stops the run rather than drop a position.
 */
export function isRevert(error: unknown): boolean {
  let reverted = false;
  for (let e = error as { name?: unknown; code?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 10; e = e.cause as typeof e, depth++) {
    if (e.code === -32603 || e.name === "InternalRpcError") return false;
    if (e.name === "ContractFunctionRevertedError" || e.name === "ExecutionRevertedError" || e.name === "RawContractError") reverted = true;
  }
  return reverted;
}

const REVERTED = Symbol("reverted");
/** The read, retried on every endpoint failure (withRetry), with a revert as an answer rather than an error. */
async function readOrRevert<T>(label: string, fn: () => Promise<T>): Promise<T | typeof REVERTED> {
  return withRetry(label, async () => {
    try {
      return await fn();
    } catch (error) {
      if (isRevert(error)) return REVERTED;
      throw error;
    }
  });
}

/**
 * Who owns a manager position at the snapshot block, or null only if it was burned by then: ownerOf AND positions both revert.
 * M1.8: this used to read any failure of either as "burned", so a rate limit or a 503 dropped a live position, and the pool's
 * account then showed 52.8M KAIRO unexplained where an earlier run at the same block showed 143.7. Every endpoint failure is now
 * retried and, if it persists, stops the run (ReplayError). It never drops a position.
 */
export async function ownerOrBurned(tokenId: bigint, readOwner: () => Promise<Address>, readPositions: () => Promise<unknown>): Promise<Address | null> {
  const owner = await readOrRevert(`ownerOf ${tokenId}`, readOwner);
  if (owner !== REVERTED) return getAddress(owner);
  const position = await readOrRevert(`positions ${tokenId}`, readPositions);
  if (position === REVERTED) return null;
  throw new ReplayError(`ownerOf(${tokenId}) reverted, though the manager still has the position`);
}
