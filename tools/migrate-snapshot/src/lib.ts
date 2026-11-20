import { readFileSync } from "node:fs";
import { decodeFunctionResult, encodeFunctionData, getAddress, isAddress, keccak256, maxUint128, maxUint256, parseAbi, type Address, type Hex } from "viem";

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

/**
 * M1.10 audit (R9-25): a fetch for viem's batch transport that refuses a JSON-RPC batch answer whose ids aren't exactly the
 * request's, each once. viem sorts a batch's answers by id and hands them out by POSITION, so an endpoint (or a proxy that splits
 * and reassembles batches) that relabels, drops, repeats or nulls an id would give one position's value to another owner. A
 * refused answer is an endpoint failure: withRetry retries it and then stops the run. Single (non-array) requests pass through.
 */
export function checkedBatchFetch(inner: (input: string | URL | Request, init?: RequestInit) => Promise<Response> = fetch) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const response = await inner(input, init);
    let sent: unknown;
    try {
      sent = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    } catch {
      return response;
    }
    if (!Array.isArray(sent) || !response.ok) return response;
    const text = await response.text();
    let got: unknown;
    try {
      got = JSON.parse(text);
    } catch {
      throw new Error("BATCH_IDS: the batch answer isn't JSON");
    }
    const want = sent.map((r: { id?: unknown }) => r.id);
    if (!Array.isArray(got)) {
      // A whole-batch error object (for example {"id":null,"error":{"code":-32005,"message":"rate limit exceeded"}}) goes back to
      // viem untouched, so its error, a rate limit included, is classed as it would be without this check (audit round 2, L-2).
      // It carries no result, so it can't hand a value to the wrong caller.
      if (got && typeof got === "object" && "error" in got && !("result" in got)) return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
      throw new Error("BATCH_IDS: a batch request was answered with a single object");
    }
    const ids = got.map((r: { id?: unknown }) => (r && typeof r === "object" ? (r as { id?: unknown }).id : undefined));
    const key = (v: unknown) => JSON.stringify(v);
    const wanted = new Set(want.map(key));
    const seen = new Set<string>();
    for (const id of ids) {
      const k = key(id);
      if (id === null || id === undefined || !wanted.has(k) || seen.has(k)) throw new Error(`BATCH_IDS: the batch answer has id ${k}, which isn't one of the request's ids exactly once`);
      seen.add(k);
    }
    if (seen.size !== wanted.size) throw new Error(`BATCH_IDS: the batch answer has ${seen.size} of the request's ${wanted.size} ids`);
    return new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}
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
  /** Owner ruling 2026-11-20: the token in dEaD's live direct positions, counted as excluded. 0 when there are none. */
  deadDirect: bigint;
  /** poolBalance less every position, dEaD's direct positions and the protocol fees. Rounding dust, or KAIRO no position explains. */
  unexplained: bigint;
}

/** Owner ruling 2026-11-20: a live position minted on the pool itself with 0x...dEaD as owner, valued at the run's block. */
export interface DeadDirectPosition {
  owner: Address;
  tickLower: number;
  tickUpper: number;
  amount: bigint;
}

/**
 * Owner ruling 2026-11-20: the live positions minted on the pool itself (not through the manager), read by the pool's positions(key).
 * One owned by 0x...dEaD is returned, to be valued and counted as excluded; any other owner's live one stops the run, DIRECT_POSITION.
 * A position with no liquidity and nothing owed isn't live.
 */
export function deadDirectPositions<M extends { owner: Address; tickLower: number; tickUpper: number }, P extends readonly [bigint, bigint, bigint, bigint, bigint]>(direct: readonly M[], reads: readonly P[], pool: Address, npm: Address): Array<{ tickLower: number; tickUpper: number; p: P }> {
  const dead: Array<{ tickLower: number; tickUpper: number; p: P }> = [];
  direct.forEach((m, i) => {
    const [liquidity, , , owed0, owed1] = reads[i];
    if (liquidity === 0n && owed0 === 0n && owed1 === 0n) return;
    if (getAddress(m.owner) === DEAD) dead.push({ tickLower: m.tickLower, tickUpper: m.tickUpper, p: reads[i] });
    else throw new ReplayError(`DIRECT_POSITION: ${m.owner} holds a live position in ${pool} at ticks ${m.tickLower}..${m.tickUpper}, minted on the pool itself, not through ${npm}. This tool can only value the manager's positions, so it can't say how much of the pool is theirs`);
  });
  return dead;
}

const U256 = 1n << 256n;
const U128 = 1n << 128n;

/**
 * Owner ruling 2026-11-20: what a direct position pays in one token on a full exit, the pool's own arithmetic. principal is what the
 * pool's burn of all the liquidity returns (read by eth_call). The burn first credits the position the fees grown inside its range
 * since it was last touched, exactly as Uniswap V3's Tick.getFeeGrowthInside and Position.update compute them, in uint256 arithmetic
 * that wraps, the fee cast to uint128; collect then pays tokensOwed. The result is tokensOwed + fees + principal.
 */
export function directPositionValue(a: { liquidity: bigint; tickCurrent: number; tickLower: number; tickUpper: number; feeGrowthGlobal: bigint; feeGrowthOutsideLower: bigint; feeGrowthOutsideUpper: bigint; feeGrowthInsideLast: bigint; tokensOwed: bigint; principal: bigint }): bigint {
  const wrap = (v: bigint) => ((v % U256) + U256) % U256;
  const below = a.tickCurrent >= a.tickLower ? a.feeGrowthOutsideLower : wrap(a.feeGrowthGlobal - a.feeGrowthOutsideLower);
  const above = a.tickCurrent < a.tickUpper ? a.feeGrowthOutsideUpper : wrap(a.feeGrowthGlobal - a.feeGrowthOutsideUpper);
  const inside = wrap(a.feeGrowthGlobal - below - above);
  const fees = ((wrap(inside - a.feeGrowthInsideLast) * a.liquidity) / U128) % U128;
  return a.tokensOwed + fees + a.principal;
}

/**
 * R10-24: --ack-pool-unexplained-raw as one canonical decimal, the only form written to proofs.json and the only form open-check
 * reads: surrounding whitespace dropped, leading zeros dropped ("0" stays "0"). Anything but digits (a sign, an exponent, hex, a
 * separator, a space inside) is refused: null.
 */
export function normaliseRaw(text: string): string | null {
  const t = text.trim();
  if (!/^[0-9]+$/.test(t)) return null;
  return BigInt(t).toString();
}

/** Below this, unexplained KAIRO in the pool is the pool's rounding: each position and swap rounds down by a few raw units. */
export const POOL_DUST_RAW = 10n ** 12n;

/**
 * Proves the position list is whole: every raw unit of the token in the pool is a position's, the protocol's, or dust. A position
 * the scan missed would show here as unexplained, and so would a plain transfer into the pool, which no tool can tell apart. Past
 * the dust the exact amount must be stated, after someone has found out which it is.
 */
export function accountPool(a: { poolBalance: bigint; positions: readonly LpPosition[]; protocolFees: bigint; ackUnexplained?: bigint; unvaluable?: readonly Unvaluable[]; deadDirect?: bigint }): PoolAccount {
  const positionsTotal = a.positions.reduce((s, p) => s + p.amount, 0n);
  const deadDirect = a.deadDirect ?? 0n;
  const unexplained = a.poolBalance - positionsTotal - a.protocolFees - deadDirect;
  if (unexplained < 0n) throw new SelfCheckError(`POOL_OVERCOUNTED: the positions (${positionsTotal})${deadDirect > 0n ? `, dEaD's direct positions (${deadDirect})` : ""} and protocol fees (${a.protocolFees}) come to more than the pool holds (${a.poolBalance}). A position was counted twice`);
  if (a.ackUnexplained !== undefined && a.ackUnexplained !== unexplained) throw new SelfCheckError(`POOL_UNEXPLAINED: --ack-pool-unexplained-raw ${a.ackUnexplained} isn't what the pool holds beyond its positions and fees: ${unexplained}`);
  if (unexplained > POOL_DUST_RAW && a.ackUnexplained === undefined) {
    // R10-07: the figure is direct transfers PLUS every unvaluable position's KAIRO, and those positions are named: their LP is
    // credited 0, so the figure can't be acknowledged as direct transfers until the owner has ruled on them.
    const ids = [...(a.unvaluable ?? [])].map((u) => u.tokenId).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
    const uv = ids.length === 0 ? "No position was unvaluable." : `It includes the KAIRO of the unvaluable positions ${ids.join(", ")} (proofs.json "unvaluable"), credited 0: explain-pool-inflow can't see them, so its total won't be this figure, and an owner ruling on those positions comes before any acknowledgement. Until then their LP is credited 0.`;
    throw new SelfCheckError(`POOL_UNEXPLAINED: the pool holds ${unexplained} raw more than every position found and its protocol fees, past ${POOL_DUST_RAW} of rounding. The figure is the token sent straight to the pool plus the token in positions that couldn't be valued; a position the scan missed would also show here, and its owner would be left out. ${uv} Find out which before anything else: re-run first (M1.8: a missed position gave a different figure on each run), then tools/migrate-checks/scripts/explain-pool-inflow.ts --block <this block> totals what was sent straight to the pool. Only if that total is this figure (with no unvaluable position), or after the owner's ruling, state it with --ack-pool-unexplained-raw ${unexplained}`);
  }
  return { poolBalance: a.poolBalance, positionsTotal, protocolFees: a.protocolFees, deadDirect, unexplained };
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
 *
 * R10-23: such an orphan Mint is what a stranger produces by calling pool.mint with the manager as recipient. PRD v2.0 §6 AR-14
 * (R9-02, owner decision 2026-11-18) accepts that risk: the tool stops before anything is signed; if it happens, the tool is changed
 * to also require the Mint's sender to be the manager, and re-run AT THE SAME BLOCK, never an earlier one.
 */
export function tokenIdsForMints(mints: ReadonlyArray<{ transactionHash: Hex; logIndex: number }>, receipts: ReadonlyMap<string, ReadonlyArray<{ address: Address; logIndex: number; tokenId: bigint | null }>>): bigint[] {
  const ids = new Set<bigint>();
  for (const mint of mints) {
    const logs = receipts.get(mint.transactionHash.toLowerCase());
    if (!logs) throw new ReplayError(`no receipt was read for ${mint.transactionHash}`);
    const next = [...logs].filter((l) => l.logIndex > mint.logIndex && l.tokenId !== null).sort((a, b) => a.logIndex - b.logIndex)[0];
    if (!next || next.tokenId === null) throw new ReplayError(`ORPHAN_MINT: the pool's Mint at ${mint.transactionHash} log ${mint.logIndex} has no IncreaseLiquidity after it from the position manager, so its position can't be named. A stranger's direct mint with the manager as recipient looks like this: PRD v2.0 §6 AR-14 (R9-02) applies. Change the tool to also require the Mint's sender to be the manager, and re-run at the same block; never fall back to an earlier block`);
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
 * skipping one would put a pool or a locker into the snapshot. G2-9: an address is all lower case, all upper case, or EIP-55;
 * mixed case with a wrong checksum is refused, since it is a typo the checksum exists to catch.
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
    const hex = trimmed.slice(2);
    if (hex !== hex.toLowerCase() && hex !== hex.toUpperCase() && trimmed !== getAddress(trimmed)) {
      throw new ReplayError(`exclusions line ${index + 1}: ${trimmed} is mixed case with a wrong EIP-55 checksum (${getAddress(trimmed)} is the checksummed form). Write it checksummed or all lower case`);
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
    if (e.name === "ContractFunctionRevertedError" || e.name === "ExecutionRevertedError" || e.name === "RawContractError" || e.name === "CallReverted") reverted = true;
  }
  return reverted;
}

/** The read, retried on every endpoint failure (withRetry), with a revert as an answer rather than an error. */
async function readOrRevert<T>(label: string, fn: () => Promise<T>): Promise<{ ok: T } | { reverted: unknown }> {
  return withRetry(label, async () => {
    try {
      return { ok: await fn() };
    } catch (error) {
      if (isRevert(error)) return { reverted: error };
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
  if ("ok" in owner) return getAddress(owner.ok);
  const position = await readOrRevert(`positions ${tokenId}`, readPositions);
  if ("reverted" in position) return null;
  throw new ReplayError(`ownerOf(${tokenId}) reverted, though the manager still has the position`);
}

// ---- R9-23: valuing a position

export const NPM_ABI = parseAbi([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 feeGrowthInside0LastX128, uint256 feeGrowthInside1LastX128, uint128 tokensOwed0, uint128 tokensOwed1)",
  "function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params) payable returns (uint256 amount0, uint256 amount1)",
  "function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params) payable returns (uint256 amount0, uint256 amount1)",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
]);

/**
 * The manager's own exit, as one multicall: decreaseLiquidity (when the position has liquidity), then collect. R9-23: collect's
 * recipient is the zero address, which the Uniswap V3 manager reads as itself, so the value never depends on whether the owner
 * can receive a token: a stranger who sends a tiny position to a USDC-blocklisted address can't make it revert for good.
 */
export function positionValueCalldata(tokenId: bigint, liquidity: bigint): Hex {
  const calls: Hex[] = [];
  if (liquidity > 0n) calls.push(encodeFunctionData({ abi: NPM_ABI, functionName: "decreaseLiquidity", args: [{ tokenId, liquidity, amount0Min: 0n, amount1Min: 0n, deadline: maxUint256 }] }));
  calls.push(encodeFunctionData({ abi: NPM_ABI, functionName: "collect", args: [{ tokenId, recipient: ZERO, amount0Max: maxUint128, amount1Max: maxUint128 }] }));
  return encodeFunctionData({ abi: NPM_ABI, functionName: "multicall", args: [calls] });
}

export interface Unvaluable {
  tokenId: bigint;
  owner: Address;
  reason: string;
}

/**
 * R9-23: what a position gives back in the token (side 0 or 1), read by `call` (positionValueCalldata from the owner, at the
 * snapshot block). An endpoint failure is retried and, if it persists, stops the run, as everywhere else. A revert is not fatal:
 * the position is credited 0 and returned as unvaluable, for proofs.json's "unvaluable" list and a printed warning. Its KAIRO
 * then counts as unexplained in the pool's account (accountPool), so a large one still stops the run there.
 */
export async function valuePosition(tokenId: bigint, owner: Address, side: 0 | 1, call: () => Promise<Hex | undefined>): Promise<{ amount: bigint; unvaluable: Unvaluable | null }> {
  const r = await readOrRevert(`value position ${tokenId}`, call);
  if ("reverted" in r) return { amount: 0n, unvaluable: { tokenId, owner, reason: safeMessage(r.reverted) || "reverted" } };
  try {
    const results = decodeFunctionResult({ abi: NPM_ABI, functionName: "multicall", data: r.ok ?? "0x" });
    const [c0, c1] = decodeFunctionResult({ abi: NPM_ABI, functionName: "collect", data: results[results.length - 1] });
    return { amount: side === 0 ? c0 : c1, unvaluable: null };
  } catch (error) {
    throw new ReplayError(`position ${tokenId} of ${owner}: the manager's answer to its own collect doesn't decode: ${safeMessage(error)}`);
  }
}

/**
 * R9-23, the proofs.json format open-check reads (agreed in d5874e50): the other-LP positions listed are the non-excluded owners'
 * worth more than 0, plus every unvaluable one at 0 (no credit row: lpCredits skips 0). The top-level "unvaluable" field is
 * { tokenId (decimal string), owner, reason (non-empty) } per position, and is left out entirely when there are none.
 */
export function listedOtherPositions(positions: readonly LpPosition[], unvaluable: readonly Unvaluable[]): LpPosition[] {
  const ids = new Set(unvaluable.map((u) => u.tokenId));
  return positions.filter((p) => !p.ownerExcluded && (p.amount > 0n || ids.has(p.tokenId)));
}
export function unvaluableField(unvaluable: readonly Unvaluable[]): { unvaluable?: Array<{ tokenId: string; owner: Address; reason: string }> } {
  if (unvaluable.length === 0) return {};
  return { unvaluable: [...unvaluable].sort((x, y) => (x.tokenId < y.tokenId ? -1 : x.tokenId > y.tokenId ? 1 : 0)).map((u) => ({ tokenId: u.tokenId.toString(), owner: u.owner, reason: u.reason || "reverted" })) };
}

// ---- R9-25: batched reads

/** Multicall3, at the address it has on every chain. Arc has it from genesis (measured at block 0 and at the head, 2026-11-18). */
export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** keccak256 of its runtime code on Arc, measured 2026-11-18: 3,808 bytes, the canonical Multicall3. Other code there is refused. */
export const MULTICALL3_CODEHASH: Hex = "0xd5c15df687b16f2ff992fc8d767b4216323184a2bbc6ee2f9c398c318e770891";
export const MULTICALL3_ABI = parseAbi([
  "struct Call3 { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call3[] calls) payable returns (Result[] returnData)",
]);

/** Refuses to run when Multicall3 has no code at the block, or other code: its answers would be someone else's. */
export function checkMulticall3(code: Hex | undefined, block: bigint): void {
  if (code === undefined || code === "0x") throw new ReplayError(`MULTICALL3_MISSING: ${MULTICALL3} has no code at block ${block}, and every balanceOf and position read goes through it`);
  const hash = keccak256(code);
  if (hash !== MULTICALL3_CODEHASH) throw new ReplayError(`MULTICALL3_CODE: the code at ${MULTICALL3} at block ${block} hashes to ${hash}, not the pinned Multicall3 ${MULTICALL3_CODEHASH}`);
}

export interface McCall {
  target: Address;
  callData: Hex;
}
export interface McResult {
  success: boolean;
  returnData: Hex;
}

/** A call inside a batch reverted, with this revert data. isRevert counts it as a revert. */
export class CallReverted extends Error {
  override name = "CallReverted";
  constructor(message: string, readonly data: Hex) {
    super(message);
  }
}

/**
 * The whole aggregate3 failed: the endpoint, or an answer that doesn't decode. It carries no cause, so isRevert can never read it as
 * a revert of the calls inside it, whatever the endpoint said; a rate limit keeps status 429 so withRetry still waits it out.
 */
export class BatchFailed extends Error {
  override name = "BatchFailed";
  status?: number;
}

/** aggregate3 over one eth_call (`ethCall` sends the data to MULTICALL3 at the snapshot block). Every call may fail on its own. */
export function multicall3Send(ethCall: (data: Hex) => Promise<Hex | undefined>): (calls: readonly McCall[]) => Promise<McResult[]> {
  return async (calls) => {
    const data = encodeFunctionData({ abi: MULTICALL3_ABI, functionName: "aggregate3", args: [calls.map((c) => ({ target: c.target, allowFailure: true, callData: c.callData }))] });
    const answer = await ethCall(data);
    const results = decodeFunctionResult({ abi: MULTICALL3_ABI, functionName: "aggregate3", data: answer ?? "0x" });
    if (results.length !== calls.length) throw new Error(`aggregate3 answered ${results.length} results for ${calls.length} calls`);
    return results.map((r) => ({ success: r.success, returnData: r.returnData }));
  };
}

/**
 * Collects the calls made in the same turn of the event loop and sends them as aggregate3 batches of at most maxBatch, one batch in
 * flight at a time. Each caller gets its own call's answer: its return data, a CallReverted with the revert data, or an error. A
 * failure with no revert data (out of gas, say) is not a revert. An endpoint failure of the batch rejects every call in it with
 * BatchFailed, and each caller's withRetry retries its own call, which goes out in a later batch. No failure is ever read as zero.
 */
export function createBatcher(send: (calls: readonly McCall[]) => Promise<McResult[]>, maxBatch: number) {
  const queue: Array<{ call: McCall; resolve: (data: Hex) => void; reject: (error: unknown) => void }> = [];
  const stats = { requests: 0, calls: 0 };
  let running = false;
  const pump = async () => {
    running = true;
    try {
      while (queue.length > 0) {
        const batch = queue.splice(0, maxBatch);
        stats.requests++;
        stats.calls += batch.length;
        let results: McResult[];
        try {
          results = await send(batch.map((b) => b.call));
        } catch (error) {
          const failed = new BatchFailed(`Multicall3 aggregate3 of ${batch.length} calls failed: ${safeMessage(error)}`);
          if (isRateLimit(error)) failed.status = 429;
          for (const b of batch) b.reject(failed);
          continue;
        }
        batch.forEach((b, i) => {
          const r = results[i];
          if (r.success) b.resolve(r.returnData);
          else if (r.returnData !== "0x") b.reject(new CallReverted(`${b.call.target} reverted inside aggregate3 (${r.returnData.slice(0, 74)})`, r.returnData));
          else b.reject(new Error(`a call to ${b.call.target} failed inside aggregate3 with no revert data, which could be out of gas: not a revert`));
        });
      }
    } finally {
      running = false;
    }
  };
  return {
    stats,
    call(call: McCall): Promise<Hex> {
      return new Promise<Hex>((resolve, reject) => {
        queue.push({ call, resolve, reject });
        if (!running && queue.length === 1) setImmediate(() => void (running ? undefined : pump()));
      });
    },
  };
}

/**
 * R9-25: [from, to] in ranges of chunkSize, `width` ranges at once, so a JSON-RPC batching transport sends them as one request.
 * Each range goes through fetchInChunks on its own, so one the endpoint refuses is halved alone and a block that can never be
 * fetched still stops the run. The result is in block order, as fetchInChunks's is.
 */
export async function fetchRangesBatched<T>(from: bigint, to: bigint, chunkSize: bigint, width: number, fetch: (from: bigint, to: bigint) => Promise<T[]>, retry?: { attempts: number; baseDelayMs: number }, onRange?: () => void): Promise<T[]> {
  const ranges: Array<[bigint, bigint]> = [];
  for (let c = from; c <= to; c += chunkSize) ranges.push([c, c + chunkSize - 1n < to ? c + chunkSize - 1n : to]);
  const out: T[] = [];
  for (let i = 0; i < ranges.length; i += width) {
    const parts = await Promise.all(ranges.slice(i, i + width).map(([a, b]) => fetchInChunks(a, b, chunkSize, fetch, onRange, retry)));
    for (const p of parts) out.push(...p);
  }
  return out;
}

/** R9-35: every chunk of logs is held to the range it was asked for (checkLogsInRange) before it is used. */
export function checkedLogFetch<L extends { blockNumber: bigint | null; removed?: boolean }, T>(getLogs: (from: bigint, to: bigint) => Promise<readonly L[]>, map: (log: L) => T): (from: bigint, to: bigint) => Promise<T[]> {
  return async (from, to) => {
    const found = await getLogs(from, to);
    checkLogsInRange(found, from, to);
    return found.map(map);
  };
}

/** R9-35: the token's Transfer logs over [from, to], each chunk range-checked, and the whole set checked for repeats (checkLogSet). */
export async function fetchTransferLogs<L extends { blockNumber: bigint | null; removed?: boolean }>(getLogs: (from: bigint, to: bigint) => Promise<readonly L[]>, map: (log: L) => TransferLike, from: bigint, to: bigint, chunkSize: bigint, width: number, retry?: { attempts: number; baseDelayMs: number }, onRange?: () => void): Promise<TransferLike[]> {
  const logs = await fetchRangesBatched(from, to, chunkSize, width, checkedLogFetch(getLogs, map), retry, onRange);
  checkLogSet(logs);
  return logs;
}

/** EIP-7702 (R9-22): an EOA delegated to `delegate` has exactly the 23 bytes 0xef0100 || delegate as its code. */
export function eip7702Delegate(code: Hex | undefined): Address | null {
  if (code === undefined || !/^0xef0100[0-9a-f]{40}$/i.test(code)) return null;
  return getAddress(`0x${code.slice(8)}`);
}
