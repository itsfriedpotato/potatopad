import { createPublicClient, http, type PublicClient } from "viem";

/**
 * Read-only client from ARC_RPC_URL. Never prints the URL. Without it this exits `exitCode` (1 by default): every tool exits 0 only when
 * every check passed, and a measurement that never ran isn't one (M1.10, R9-18). The name is kept for its six callers.
 */
export function clientOrSkip(script: string, exitCode = 1): PublicClient {
  const url = process.env.ARC_RPC_URL;
  if (!url) {
    console.error(`${script}: NOT RUN. ARC_RPC_URL is not set, so nothing was measured. This is not a result. Exit ${exitCode}.`);
    process.exit(exitCode);
  }
  return createPublicClient({ transport: http(url, { retryCount: 0, timeout: 60_000 }) }) as PublicClient;
}

/** viem errors embed the request URL, and provider URLs carry API keys. Nothing else may print an RPC error. */
export function safeMessage(error: unknown): string {
  const shortMessage = (error as { shortMessage?: unknown })?.shortMessage;
  const message = typeof shortMessage === "string" ? shortMessage : error instanceof Error ? error.message : String(error);
  // A browser page imports this too (DD5): there is no `process` there, and the page's own URL is scrubbed by the regexes below.
  const url = typeof process === "undefined" ? undefined : process.env.ARC_RPC_URL;
  const scrubbed = url ? message.split(url).join("<ARC_RPC_URL>") : message;
  return scrubbed.replace(/https?:\/\/\S+/g, "<url>").replace(/wss?:\/\/\S+/g, "<url>");
}

export async function withRetry<T>(fn: () => Promise<T>, attempts = 4, baseDelayMs = 300): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await waitOutRateLimit(fn);
    } catch (error) {
      last = error;
      if (attempt < attempts) await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** (attempt - 1)));
    }
  }
  throw last;
}

/**
 * True when the endpoint says "slow down", not "ask for less". Viem reports code -32005 as "Request exceeds defined
 * limit" with the provider's text in `details`, and some providers use -32005 for an oversized range too, so the
 * text decides. Halving on a rate limit is the wrong move: it shrinks a good chunk to nothing, then aborts.
 */
export function isRateLimit(error: unknown): boolean {
  const e = error as { code?: unknown; status?: unknown; details?: unknown; shortMessage?: unknown; message?: unknown; cause?: unknown };
  const text = [e?.details, e?.shortMessage, e?.message].filter((t) => typeof t === "string").join(" ").toLowerCase();
  if (e?.status === 429 || text.includes("rate limit") || text.includes("too many requests")) return true;
  return e?.cause !== undefined && e.cause !== error ? isRateLimit(e.cause) : false;
}

const RATE_LIMIT_WAITS = 12;
const RATE_LIMIT_MAX_WAIT_MS = 30_000;

/** Waits out rate limits with capped exponential backoff, and rethrows every other error at once. */
export async function waitOutRateLimit<T>(fn: () => Promise<T>): Promise<T> {
  for (let wait = 0; ; wait++) {
    try {
      return await fn();
    } catch (error) {
      if (!isRateLimit(error) || wait >= RATE_LIMIT_WAITS) throw error;
      await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** wait, RATE_LIMIT_MAX_WAIT_MS)));
    }
  }
}

/**
 * Fetches [from, to] in chunks, halving a chunk the endpoint refuses as too large. A rate limit is waited out and
 * never halves. A single block that fails aborts: no gaps.
 */
export async function chunked<T>(from: bigint, to: bigint, size: bigint, fetch: (a: bigint, b: bigint) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  let cursor = from;
  let step = size;
  while (cursor <= to) {
    const end = cursor + step - 1n < to ? cursor + step - 1n : to;
    try {
      out.push(...(await withRetry(() => fetch(cursor, end), 3, 200)));
      cursor = end + 1n;
    } catch (error) {
      if (step === 1n || isRateLimit(error)) throw error;
      step = step / 2n > 0n ? step / 2n : 1n;
    }
  }
  return out;
}

export function fail(error: unknown): never {
  console.error(`ERROR: ${safeMessage(error)}`);
  process.exit(1);
}
