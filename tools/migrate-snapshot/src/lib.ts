import { readFileSync } from "node:fs";
import { getAddress, isAddress, type Address } from "viem";

export const ZERO: Address = "0x0000000000000000000000000000000000000000";
export const DEAD: Address = "0x000000000000000000000000000000000000dEaD";
/** The KAIRO v3 pool (PRD section 3). */
export const KAIRO_V3_POOL: Address = "0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db";
/** The Arc v4 singleton (ARC_V4_NOTES.md). Excluded whatever it holds, which is PRD section 3's "if it holds any". */
export const ARC_V4_POOL_MANAGER: Address = "0x8366a39CC670B4001A1121B8F6A443A643e40951";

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
}

export class ReplayError extends Error {}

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
